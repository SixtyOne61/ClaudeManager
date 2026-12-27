//! Worktree d'une exécution de tâche planifiée (*Modifier le code*, voir
//! .scratch/taches-planifiees/spec.md) : créé, commité puis retiré par l'app.
//!
//! `claude --worktree` part de la branche distante par défaut : l'app crée donc elle-même le
//! worktree, depuis le `HEAD` local. Il est rangé comme ceux de Claude Code
//! (`<projet>\.claude\worktrees\<nom>`, branche `worktree-<nom>`), pour que sa conversation
//! s'affiche sous le projet (voir worktrees.rs).

use super::git::{self, git, git_ok};
use crate::ui_error::ui_err;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::path::{Path, PathBuf};

/// Gardé par l'interface avec l'exécution, et redonné tel quel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    pub name: String,
    /// Racine du dépôt principal.
    pub repo: PathBuf,
    pub path: PathBuf,
    /// Dossier de la conversation : celui du projet dans le worktree (le projet peut être un
    /// sous-dossier du dépôt).
    pub cwd: PathBuf,
    pub branch: String,
    /// Commit de départ.
    pub base: String,
    /// Branche du dépôt principal au départ. `None` : HEAD détachée.
    pub base_branch: Option<String>,
}

impl Worktree {
    /// Encore un worktree : sans son `.git`, git lancé dans ce dossier parlerait du dépôt principal.
    fn is_linked(&self) -> bool {
        self.path.join(".git").exists()
    }

    fn branch_ref(&self) -> String {
        format!("refs/heads/{}", self.branch)
    }
}

fn current_branch(root: &Path) -> Result<Option<String>, String> {
    let out = git(root, &["symbolic-ref", "-q", "--short", "HEAD"])?;
    Ok(out.ok.then(|| out.stdout.trim().to_string()))
}

/// Ignore les worktrees de `.claude/worktrees` dans le dépôt principal, s'ils ne le sont pas déjà :
/// ils y apparaîtraient comme fichiers non suivis, et un `git add -A` les prendrait. Écrit dans
/// `info/exclude`, propre à cette copie du dépôt : aucun fichier suivi ne change.
fn ignore_worktrees(repo: &Path, path: &Path) -> Result<(), String> {
    let relative = format!("{}/", super::relative(repo, path));
    if git(repo, &["check-ignore", "-q", &relative])?.ok {
        return Ok(());
    }
    let file = repo.join(git_ok(repo, &["rev-parse", "--git-path", "info/exclude"])?.trim());
    let failed = |e: std::io::Error| ui_err("vcs.commandFailed", json!({ "detail": format!("{} : {e}", file.display()) }));
    let mut text = match std::fs::read(&file) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(failed(e)),
    };
    if !text.is_empty() && !text.ends_with(b"\n") {
        text.push(b'\n');
    }
    text.extend_from_slice(b"**/.claude/worktrees/\n");
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(failed)?;
    }
    std::fs::write(&file, text).map_err(failed)
}

/// Nouveau worktree du projet `project` (dans le dépôt `repo`), sur une nouvelle branche qui part
/// du `HEAD` local.
pub fn create(repo: &Path, project: &Path, name: &str) -> Result<Worktree, String> {
    crate::pty::validate_worktree_name(name)?;
    let base = git_ok(repo, &["rev-parse", "--verify", "HEAD"])?.trim().to_string();
    let prefix = git_ok(project, &["rev-parse", "--show-prefix"])?.trim().to_string();
    let path = project.join(".claude").join("worktrees").join(name);
    let branch = format!("worktree-{name}");
    let base_branch = current_branch(repo)?;
    ignore_worktrees(repo, &path)?;
    git_ok(repo, &["worktree", "add", "--no-track", "-b", &branch, &path.to_string_lossy(), &base])?;
    // Projet pas encore commité dans son dépôt : son dossier n'existe pas dans le worktree.
    let cwd = Some(prefix.split('/').filter(|p| !p.is_empty()).fold(path.clone(), |dir, p| dir.join(p))).filter(|d| d.is_dir()).unwrap_or_else(|| path.clone());
    Ok(Worktree { name: name.into(), repo: repo.to_path_buf(), path, cwd, branch, base, base_branch })
}

/// Commite tout le worktree sur sa branche, sans pousser. Renvoie le hash court du dernier commit
/// de la branche, ou `None` si rien n'a changé depuis le départ (un commit fait par Claude malgré
/// la consigne compte). Refusé si Claude a changé de branche.
pub fn commit(w: &Worktree, message: &str) -> Result<Option<String>, String> {
    if !w.is_linked() {
        return Err(crate::pty::folder_missing(&w.path.to_string_lossy()));
    }
    if current_branch(&w.path)?.as_deref() != Some(w.branch.as_str()) {
        return Err(ui_err("vcs.wrongBranch", json!({ "branch": w.branch })));
    }
    git::commit(&w.path, message)?;
    if git::head_commit(&w.path).as_deref() == Some(w.base.as_str()) {
        return Ok(None);
    }
    Ok(Some(git_ok(&w.path, &["rev-parse", "--short", "HEAD"])?.trim().to_string()))
}

/// Reste-t-il quelque chose à traiter : un commit depuis le départ, ou du travail non commité ?
pub fn has_work(w: &Worktree) -> Result<bool, String> {
    if w.is_linked() && (git::head_commit(&w.path).as_deref() != Some(w.base.as_str()) || !git::dirty_paths(&w.path)?.is_empty()) {
        return Ok(true);
    }
    let tip = git(&w.repo, &["rev-parse", "-q", "--verify", &w.branch_ref()])?;
    Ok(tip.ok && tip.stdout.trim() != w.base)
}

/// Retire le worktree. `discard` : avec sa branche et tout son travail. Sinon la branche est
/// gardée, et c'est refusé s'il reste du travail qu'elle ne contient pas. Déjà retiré à la main :
/// ce n'est pas une erreur, ni si le dépôt principal n'existe plus non plus.
pub fn remove(w: &Worktree, discard: bool) -> Result<(), String> {
    if !w.repo.exists() && !w.path.exists() {
        return Ok(());
    }
    if w.is_linked() {
        if !discard {
            if !git::dirty_paths(&w.path)?.is_empty() {
                return Err(ui_err("vcs.uncommittedWork", json!({ "path": w.path })));
            }
            if current_branch(&w.path)?.as_deref() != Some(w.branch.as_str()) {
                return Err(ui_err("vcs.wrongBranch", json!({ "branch": w.branch })));
            }
        }
        // `--force` : sans lui, git refuse aussi un worktree propre qui a des sous-modules.
        let out = git(&w.repo, &["worktree", "remove", "--force", &w.path.to_string_lossy()])?;
        if !out.ok && w.is_linked() {
            return Err(super::failed(&out));
        }
    }
    // Suppression commencée par git mais pas finie (fichier ouvert, chemin trop long) : seulement
    // un dossier que `create` a pu faire.
    if w.path.exists() && !w.is_linked() && crate::worktrees::split_worktree_path(&w.path.to_string_lossy()).is_some() {
        std::fs::remove_dir_all(&w.path).map_err(|e| ui_err("vcs.commandFailed", json!({ "detail": format!("{} : {e}", w.path.display()) })))?;
    }
    git_ok(&w.repo, &["worktree", "prune"])?;
    if discard && git(&w.repo, &["rev-parse", "-q", "--verify", &w.branch_ref()])?.ok {
        git_ok(&w.repo, &["branch", "-D", &w.branch])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn sh(dir: &Path, args: &[&str]) -> String {
        git_ok(dir, args).unwrap().trim().to_string()
    }

    /// Dépôt dont le `HEAD` local est en avance sur la branche distante, avec un travail en cours.
    fn repo() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let (remote, work) = (tmp.path().join("remote.git"), tmp.path().join("mon projet"));
        fs::create_dir_all(&remote).unwrap();
        fs::create_dir_all(work.join("app")).unwrap();
        sh(&remote, &["init", "-q", "--bare", "-b", "main"]);
        sh(&work, &["init", "-q", "-b", "main"]);
        for (k, v) in [("user.email", "t@t"), ("user.name", "t"), ("core.autocrlf", "false")] {
            sh(&work, &["config", k, v]);
        }
        fs::write(work.join("a.txt"), "1").unwrap();
        fs::write(work.join("app/b.txt"), "1").unwrap();
        fs::write(work.join(".gitignore"), "node_modules\n").unwrap();
        sh(&work, &["add", "-A"]);
        sh(&work, &["commit", "-qm", "un"]);
        sh(&work, &["remote", "add", "origin", remote.to_str().unwrap()]);
        sh(&work, &["push", "-q", "-u", "origin", "main"]);
        fs::write(work.join("local.txt"), "1").unwrap();
        sh(&work, &["add", "-A"]);
        sh(&work, &["commit", "-qm", "pas poussé"]);
        fs::write(work.join("a.txt"), "en cours").unwrap();
        (tmp, work)
    }
    fn has_branch(repo: &Path, w: &Worktree) -> bool {
        git(repo, &["rev-parse", "-q", "--verify", &w.branch_ref()]).unwrap().ok
    }

    #[test]
    fn works_from_local_head_and_leaves_the_main_folder_alone() {
        let (_tmp, work) = repo();
        let before = crate::scheduled_tasks::git_state(&work).unwrap();
        let w = create(&work, &work, "menage-1").unwrap();
        assert_eq!((w.branch.as_str(), w.base_branch.as_deref()), ("worktree-menage-1", Some("main")));
        assert_eq!(w.base, sh(&work, &["rev-parse", "HEAD"]));
        assert!(w.cwd.join("local.txt").exists());
        assert_eq!(fs::read_to_string(w.path.join("a.txt")).unwrap(), "1");

        fs::remove_file(w.path.join("local.txt")).unwrap();
        fs::write(w.path.join("neuf.txt"), "1").unwrap();
        let hash = commit(&w, "Ménage").unwrap().unwrap();
        assert_eq!(hash, sh(&work, &["rev-parse", "--short", "worktree-menage-1"]));
        assert_eq!(sh(&w.path, &["status", "--porcelain"]), "");
        assert_eq!(sh(&work, &["ls-remote", "--heads", "origin", "worktree-menage-1"]), "");
        assert!(has_work(&w).unwrap());
        // Dossier principal : même commit, même travail en cours, worktree invisible.
        assert_eq!(crate::scheduled_tasks::git_state(&work).unwrap(), before);
        // Ignoré une seule fois.
        create(&work, &work, "menage-2").unwrap();
        assert_eq!(fs::read_to_string(work.join(".git/info/exclude")).unwrap().matches("worktrees").count(), 1);
    }

    #[test]
    fn project_in_a_subfolder() {
        let (_tmp, work) = repo();
        let w = create(&work, &work.join("app"), "m").unwrap();
        assert_eq!(w.cwd, work.join("app/.claude/worktrees/m/app"));
        assert!(w.cwd.join("b.txt").exists());
        assert_eq!(git::dirty_paths(&work).unwrap(), ["a.txt"]);
    }

    #[test]
    fn nothing_to_commit() {
        let (_tmp, work) = repo();
        let w = create(&work, &work, "m").unwrap();
        assert_eq!(commit(&w, "x"), Ok(None));
        assert_eq!(has_work(&w), Ok(false));
        // Fichiers ignorés seulement (dépendances installées).
        fs::create_dir(w.path.join("node_modules")).unwrap();
        fs::write(w.path.join("node_modules/x"), "1").unwrap();
        assert_eq!(has_work(&w), Ok(false));
        remove(&w, true).unwrap();
        assert!(!w.path.exists() && !has_branch(&work, &w));
    }

    #[test]
    fn commit_made_by_claude_counts_but_another_branch_is_refused() {
        let (_tmp, work) = repo();
        let w = create(&work, &work, "m").unwrap();
        fs::write(w.path.join("neuf"), "1").unwrap();
        sh(&w.path, &["add", "-A"]);
        sh(&w.path, &["commit", "-qm", "par Claude"]);
        assert_eq!(commit(&w, "x").unwrap(), Some(sh(&w.path, &["rev-parse", "--short", "HEAD"])));
        sh(&w.path, &["switch", "-qc", "autre"]);
        assert!(commit(&w, "x").unwrap_err().contains("vcs.wrongBranch"));
        assert!(remove(&w, false).unwrap_err().contains("vcs.wrongBranch"));
    }

    #[test]
    fn refused_by_a_hook_keeps_the_work() {
        let (_tmp, work) = repo();
        let hook = work.join(".git/hooks/pre-commit");
        fs::create_dir_all(hook.parent().unwrap()).unwrap();
        fs::write(&hook, "#!/bin/sh\necho 'lint en echec' >&2\nexit 1\n").unwrap();
        #[cfg(unix)]
        fs::set_permissions(&hook, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
        let w = create(&work, &work, "m").unwrap();
        fs::write(w.path.join("neuf"), "1").unwrap();
        assert!(commit(&w, "x").unwrap_err().contains("lint en echec"));
        assert!(w.path.join("neuf").exists());
        assert_eq!(has_work(&w), Ok(true));
        // Travail non commité : « Branche traitée » refusé.
        assert!(remove(&w, false).unwrap_err().contains("vcs.uncommittedWork"));
        assert!(w.path.join("neuf").exists());
    }

    #[test]
    fn treated_keeps_the_branch_and_discarded_removes_it() {
        let (_tmp, work) = repo();
        for discard in [false, true] {
            let w = create(&work, &work, if discard { "jetee" } else { "traitee" }).unwrap();
            fs::write(w.path.join("neuf"), "1").unwrap();
            commit(&w, "x").unwrap().unwrap();
            if discard {
                fs::write(w.path.join("encore"), "1").unwrap();
            }
            remove(&w, discard).unwrap();
            assert!(!w.path.exists());
            assert_eq!(has_branch(&work, &w), !discard);
            // Déjà fait : sans effet.
            remove(&w, discard).unwrap();
        }
        assert_eq!(sh(&work, &["worktree", "list", "--porcelain"]).matches("worktree ").count(), 1);
    }

    #[test]
    fn main_repository_deleted() {
        let (_tmp, work) = repo();
        let w = create(&work, &work, "m").unwrap();
        fs::remove_dir_all(&work).unwrap();
        // Contenu inconnu : jamais retiré sans un choix de l'utilisateur.
        assert!(has_work(&w).is_err());
        assert_eq!(remove(&w, true), Ok(()));
        assert_eq!(remove(&w, false), Ok(()));
    }

    #[test]
    fn worktree_deleted_by_hand() {
        let (_tmp, work) = repo();
        let w = create(&work, &work, "m").unwrap();
        fs::write(w.path.join("neuf"), "1").unwrap();
        commit(&w, "x").unwrap();
        fs::remove_dir_all(&w.path).unwrap();
        assert_eq!(has_work(&w), Ok(true));
        assert!(commit(&w, "x").unwrap_err().contains("folderMissing"));
        remove(&w, true).unwrap();
        assert!(!has_branch(&work, &w));
    }
}

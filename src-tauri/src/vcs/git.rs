//! git : la changelist cible est tout le travail non poussé de la branche, comparé à la
//! **base** (point commun avec la branche distante suivie, ou à défaut `origin/HEAD`, ou à
//! défaut `HEAD`) : commits en avance, modifications non commitées et fichiers non suivis non
//! ignorés. La review de la file du Chantier relit seulement le travail du ticket : les
//! modifications non commitées et les fichiers non suivis, comparés à `HEAD` ([`uncommitted_files`]).

use super::{base_name, diff, failed, run, write_base, FileDiff, Output, Repo, Kind, Status};
use crate::ui_error::ui_err;
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

/// Arbre vide de git : base d'un dépôt sans aucun commit.
const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/// Racine du dépôt qui contient `dir` : premier dossier parent qui a une entrée `.git`
/// (dossier, ou fichier pour un worktree git). Ne lance pas `git`.
pub fn detect(dir: &Path) -> Option<Repo> {
    dir.ancestors().find(|d| d.join(".git").exists()).map(|root| Repo {
        kind: Kind::Git,
        root: root.to_path_buf(),
        client: None,
        user: None,
    })
}

/// git accepte de travailler dans `root` (un `.git` présent ne suffit pas : propriétaire
/// différent, `safe.directory`, worktree cassé, git absent). Erreur : pas de réponse à temps.
pub fn usable(root: &Path) -> Result<bool, String> {
    Ok(super::answered(check_repo(root))?.is_some())
}

/// Git accepte-t-il ce dossier comme dépôt ? Sinon, son message d'erreur.
fn check_repo(root: &Path) -> Result<(), String> {
    let repo = git(root, &["rev-parse", "--git-dir"])?;
    if repo.ok { Ok(()) } else { Err(failed(&repo)) }
}

pub(super) fn git(root: &Path, args: &[&str]) -> Result<Output, String> {
    let mut all = vec!["-c", "core.quotepath=false"];
    all.extend_from_slice(args);
    run("git", &all, root, None)
}

pub(super) fn git_ok(root: &Path, args: &[&str]) -> Result<String, String> {
    let out = git(root, args)?;
    if out.ok { Ok(out.stdout) } else { Err(failed(&out)) }
}

fn verify(root: &Path, rev: &str) -> Result<bool, String> {
    Ok(git(root, &["rev-parse", "-q", "--verify", rev])?.ok)
}

/// `HEAD`, ou l'arbre vide dans un dépôt sans commit. Erreur si git refuse le dossier.
fn head(root: &Path) -> Result<String, String> {
    // Un `.git` présent ne suffit pas : git peut refuser le dossier (propriétaire différent,
    // `safe.directory`, worktree cassé). Sans ce contrôle, `HEAD` paraîtrait absent et `git diff`
    // tournerait hors dépôt (aide de `--no-index` au lieu de la vraie erreur).
    check_repo(root)?;
    Ok(if verify(root, "HEAD")? { "HEAD".to_string() } else { EMPTY_TREE.to_string() })
}

/// Base de comparaison (voir l'en-tête du module).
fn base(root: &Path) -> Result<String, String> {
    let head = head(root)?;
    if head == EMPTY_TREE {
        return Ok(head);
    }
    for remote in ["@{u}", "refs/remotes/origin/HEAD"] {
        if verify(root, remote)? {
            let out = git(root, &["merge-base", "HEAD", remote])?;
            if out.ok {
                return Ok(out.stdout.trim().to_string());
            }
        }
    }
    Ok("HEAD".to_string())
}

/// Fichiers de la changelist cible, avec leur diff.
/// `ignore_ws` : le diff ignore les changements de blancs (espaces, tabs, fins de ligne) et les
/// lignes vides ajoutées ou supprimées.
pub fn files(root: &Path, ignore_ws: bool) -> Result<Vec<FileDiff>, String> {
    files_since(root, &base(root)?, ignore_ws)
}

/// Comme [`files`], mais seulement les changements non commités (modifiés, supprimés, non suivis
/// non ignorés) : le travail d'un ticket de la file du Chantier, les tickets précédents étant
/// déjà commités.
pub fn uncommitted_files(root: &Path, ignore_ws: bool) -> Result<Vec<FileDiff>, String> {
    files_since(root, &head(root)?, ignore_ws)
}

fn files_since(root: &Path, base: &str, ignore_ws: bool) -> Result<Vec<FileDiff>, String> {
    let base = base.to_string();
    let statuses = git_ok(root, &["diff", "--no-renames", "--name-status", "-z", &base])?;
    let numstat = git_ok(root, &["diff", "--no-renames", "--numstat", "-z", &base])?;
    // Préfixes forcés : `diff.mnemonicPrefix` / `diff.noprefix` de l'utilisateur changeraient les
    // en-têtes `diff --git a/… b/…` que [`split_diff`] reconnaît.
    let mut text_args = vec!["diff", "--no-renames", "--no-color", "--no-ext-diff", "--src-prefix=a/", "--dst-prefix=b/"];
    if ignore_ws {
        text_args.extend_from_slice(&["-w", "--ignore-blank-lines"]);
    }
    text_args.push(&base);
    let text = git_ok(root, &text_args)?;
    let untracked = git_ok(root, &["ls-files", "--others", "--exclude-standard", "-z"])?;

    let binaries = parse_numstat_binaries(&numstat);
    let chunks = split_diff(&text);
    let mut out: Vec<FileDiff> = parse_name_status(&statuses)
        .into_iter()
        .map(|(status, path)| {
            let binary = binaries.contains(&path);
            let diff = if binary { None } else { chunks.iter().find(|(p, _)| *p == path).map(|(_, c)| diff::with_header(&path, c)) };
            FileDiff { path, status, binary, diff, view: None, ws_only: false, external_diff: false }
        })
        .collect();
    for path in untracked.split('\0').filter(|p| !p.is_empty()) {
        let bytes = std::fs::read(root.join(path)).unwrap_or_default();
        let binary = diff::is_binary(&bytes);
        let diff = (!binary).then(|| diff::added(path, &String::from_utf8_lossy(&bytes)));
        out.push(FileDiff { path: path.to_string(), status: Status::Added, binary, diff, view: None, ws_only: false, external_diff: false });
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Commit de `HEAD` (`None` : dépôt sans commit, ou refusé par git).
pub fn head_commit(root: &Path) -> Option<String> {
    git_ok(root, &["rev-parse", "-q", "--verify", "HEAD"]).ok().map(|s| s.trim().to_string())
}

/// Fichiers modifiés, supprimés ou non suivis (non ignorés), relatifs à la racine. Sans prendre
/// `index.lock` : ne gêne pas une commande git lancée au même moment.
pub fn dirty_paths(root: &Path) -> Result<Vec<String>, String> {
    Ok(dirty_entries(root)?.into_iter().map(|(path, _)| path).collect())
}

/// Comme [`dirty_paths`], avec `true` pour un fichier suivi par git. Un fichier retiré de l'index mais
/// encore sur le disque y est deux fois : suivi, puis non suivi.
pub fn dirty_entries(root: &Path) -> Result<Vec<(String, bool)>, String> {
    let out = git_ok(root, &["--no-optional-locks", "status", "--porcelain=v1", "-z", "-uall", "--no-renames"])?;
    Ok(out.split('\0').filter_map(|e| Some((e.get(3..).filter(|p| !p.is_empty())?.to_string(), !e.starts_with("??")))).collect())
}

/// Le dépôt a-t-il encore ce commit ? (réécrit puis nettoyé par git : non)
pub fn has_commit(root: &Path, commit: &str) -> Result<bool, String> {
    verify(root, &format!("{commit}^{{commit}}"))
}

/// Contenu d'un fichier dans un commit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Blob {
    /// Pas de fichier de ce nom (ou un sous-module).
    Absent,
    /// Plus gros que la limite demandée.
    TooBig,
    Bytes(Vec<u8>),
}

/// Contenus de fichiers `(commit, chemin)` tels que git les garde (sans filtre : ni fins de
/// ligne converties, ni git LFS), dans l'ordre demandé. Deux processus git en tout.
pub fn blobs(root: &Path, wanted: &[(&str, &str)], max_bytes: u64) -> Result<Vec<Blob>, String> {
    if wanted.is_empty() {
        return Ok(Vec::new());
    }
    let batch = |mode: &str, lines: &mut dyn Iterator<Item = String>| -> Result<Vec<u8>, String> {
        let input: String = lines.map(|l| l + "\n").collect();
        let out = super::run_bytes("git", &["cat-file", mode], root, Some(&input))?;
        if out.status.success() { Ok(out.stdout) } else { Err(ui_err("vcs.commandFailed", json!({ "detail": String::from_utf8_lossy(&out.stderr).trim() }))) }
    };
    let bad = || ui_err("vcs.commandFailed", json!({ "detail": "git cat-file" }));
    // « <objet> blob <taille> », ou « <demande> missing ».
    let checked = batch("--batch-check", &mut wanted.iter().map(|(rev, path)| format!("{rev}:{path}")))?;
    let found: Vec<Option<(String, u64)>> = String::from_utf8_lossy(&checked)
        .lines()
        .map(|l| {
            let mut parts = l.rsplitn(3, ' ');
            let (size, kind, id) = (parts.next()?.parse().ok()?, parts.next()?, parts.next()?);
            (kind == "blob").then(|| (id.to_string(), size))
        })
        .collect();
    if found.len() != wanted.len() {
        return Err(bad());
    }
    let read = |f: &&(String, u64)| f.1 <= max_bytes;
    let raw = batch("--batch", &mut found.iter().flatten().filter(read).map(|(id, _)| id.clone()))?;
    // Pour chaque objet : une ligne d'en-tête, son contenu, un retour à la ligne.
    let mut rest = raw.as_slice();
    found
        .iter()
        .map(|f| match f {
            None => Ok(Blob::Absent),
            Some((_, size)) if *size > max_bytes => Ok(Blob::TooBig),
            Some((_, size)) => {
                let start = rest.iter().position(|&b| b == b'\n').ok_or_else(bad)? + 1;
                let end = start + *size as usize;
                let bytes = rest.get(start..end).ok_or_else(bad)?.to_vec();
                rest = rest.get(end + 1..).unwrap_or_default();
                Ok(Blob::Bytes(bytes))
            }
        })
        .collect()
}

/// Fichiers de `paths` pour lesquels `.gitattributes` règle l'attribut `name`, à vrai ou à faux.
pub fn flags(root: &Path, name: &str, paths: &[&str]) -> Result<HashMap<String, bool>, String> {
    if paths.is_empty() {
        return Ok(HashMap::new());
    }
    let input: String = paths.iter().map(|p| format!("{p}\0")).collect();
    let out = super::run_bytes("git", &["check-attr", "-z", "--stdin", name], root, Some(&input))?;
    if !out.status.success() {
        return Err(ui_err("vcs.commandFailed", json!({ "detail": String::from_utf8_lossy(&out.stderr).trim() })));
    }
    let text = String::from_utf8_lossy(&out.stdout);
    let fields: Vec<&str> = text.split('\0').collect();
    let flag = |value: &str| match value {
        "set" | "true" => Some(true),
        "unset" | "false" => Some(false),
        _ => None,
    };
    // Chemin, attribut, valeur.
    Ok(fields.as_chunks::<3>().0.iter().filter_map(|f| Some((f[0].to_string(), flag(f[2])?))).collect())
}

/// Fichiers qui diffèrent entre deux commits (`None` : dépôt encore sans commit).
pub fn paths_since(root: &Path, from: Option<&str>, to: Option<&str>) -> Result<Vec<String>, String> {
    paths_between(root, from.unwrap_or(EMPTY_TREE), to.unwrap_or(EMPTY_TREE))
}

/// Fichiers qui diffèrent entre deux commits.
pub fn paths_between(root: &Path, from: &str, to: &str) -> Result<Vec<String>, String> {
    let out = git_ok(root, &["diff", "--no-renames", "--name-only", "-z", from, to])?;
    Ok(out.split('\0').filter(|p| !p.is_empty()).map(str::to_string).collect())
}

/// `git diff --name-status -z` : `M\0chemin\0A\0chemin\0…`.
fn parse_name_status(s: &str) -> Vec<(Status, String)> {
    let parts: Vec<&str> = s.split('\0').collect();
    parts
        .chunks(2)
        .filter(|c| c.len() == 2 && !c[1].is_empty())
        .map(|c| {
            let status = match c[0].chars().next() {
                Some('A') => Status::Added,
                Some('D') => Status::Deleted,
                _ => Status::Modified,
            };
            (status, c[1].to_string())
        })
        .collect()
}

/// `git diff --numstat -z` : `ajouts\tsuppressions\tchemin\0` ; un binaire a `-\t-`.
fn parse_numstat_binaries(s: &str) -> HashSet<String> {
    s.split('\0')
        .filter_map(|rec| {
            let mut f = rec.splitn(3, '\t');
            match (f.next(), f.next(), f.next()) {
                (Some("-"), Some("-"), Some(p)) => Some(p.to_string()),
                _ => None,
            }
        })
        .collect()
}

/// Découpe la sortie de `git diff` par fichier : `(chemin, morceau)`.
fn split_diff(text: &str) -> Vec<(String, String)> {
    const HEAD: &str = "diff --git a/";
    let mut out: Vec<(String, String)> = Vec::new();
    for line in text.split_inclusive('\n') {
        if let Some(rest) = line.strip_prefix(HEAD) {
            // « a/<p> b/<p> » sans renommage : les deux chemins sont identiques.
            let rest = rest.trim_end_matches('\n');
            let path = rest.get(..rest.len().saturating_sub(3) / 2).filter(|p| !p.is_empty()).unwrap_or(rest);
            out.push((path.to_string(), String::new()));
        } else if let Some((_, chunk)) = out.last_mut() {
            chunk.push_str(line);
        }
    }
    out
}

/// Version de base d'un fichier **modifié** (`rel_path` : relatif à la racine, séparateurs `/`),
/// écrite dans `dest_dir` sous `<nom>#<sha court>.<ext>`. La base est celle du diff de la review
/// ([`base`]). Les filtres du dépôt (git LFS, fins de ligne) sont appliqués, comme pour le fichier
/// du disque. Fichier absent de la base (ajouté) ou du disque (supprimé) : erreur.
pub fn base_file(root: &Path, rel_path: &str, dest_dir: &Path) -> Result<PathBuf, String> {
    let base = base(root)?;
    let spec = format!("{base}:{rel_path}");
    if base == EMPTY_TREE || !git(root, &["cat-file", "-e", &spec])?.ok || !root.join(rel_path).is_file() {
        return Err(ui_err("vcs.noBaseFile", json!({ "path": rel_path })));
    }
    let short = git_ok(root, &["rev-parse", "--short", &base])?.trim().to_string();
    write_base(&dest_dir.join(base_name(rel_path, &short)), &file_at(root, &base, rel_path)?)
}

/// Contenu d'un fichier dans un commit, tel que git l'écrirait sur le disque : filtres du dépôt
/// appliqués (git LFS, fins de ligne).
pub fn file_at(root: &Path, commit: &str, rel_path: &str) -> Result<Vec<u8>, String> {
    git_bytes(root, &["cat-file", "--filters", &format!("{commit}:{rel_path}")])
}

/// Comme [`git`], mais la sortie standard reste en octets (contenu d'un fichier binaire).
fn git_bytes(root: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let mut all = vec!["-c", "core.quotepath=false"];
    all.extend_from_slice(args);
    let out = super::run_bytes("git", &all, root, None)?;
    if !out.status.success() {
        return Err(ui_err("vcs.commandFailed", json!({ "detail": String::from_utf8_lossy(&out.stderr).trim() })));
    }
    Ok(out.stdout)
}

/// Commits relus par [`needs_signoff`] : assez pour passer une longue série de commits sans
/// `Signed-off-by`.
const SIGNOFF_HISTORY: &str = "-200";

/// Le dépôt attend-il un `Signed-off-by` (DCO, `git commit -s`) ? Oui si l'utilisateur en a mis un
/// à l'un de ses commits récents, ou si `CONTRIBUTING.md` en parle. La signature cryptographique
/// (`commit.gpgSign`) n'est pas concernée : `git commit` l'applique de lui-même.
fn needs_signoff(root: &Path) -> bool {
    let documented = ["CONTRIBUTING.md", ".github/CONTRIBUTING.md", "docs/CONTRIBUTING.md"].iter().any(|p| {
        std::fs::read(root.join(p)).is_ok_and(|b| {
            let text = String::from_utf8_lossy(&b).to_lowercase();
            ["signed-off-by", "git commit -s", "git commit --signoff"].iter().any(|s| text.contains(s))
        })
    });
    if documented {
        return true;
    }
    let Ok(email) = git_ok(root, &["config", "user.email"]) else { return false };
    let email = email.trim().to_lowercase();
    if email.is_empty() {
        return false;
    }
    // Une ligne par commit : e-mail de l'auteur, tabulation, ses `Signed-off-by`.
    let format = "--format=%ae%x09%(trailers:key=Signed-off-by,valueonly,separator=%x2C)";
    let Ok(log) = git_ok(root, &["log", SIGNOFF_HISTORY, "--no-merges", format]) else { return false };
    let signed = format!("<{email}>");
    log.to_lowercase().lines().filter_map(|l| l.split_once('\t')).any(|(author, signoffs)| author == email && signoffs.contains(&signed))
}

/// Tout ajouter et commiter si besoin, sans pousser, avec un `Signed-off-by` si le dépôt en
/// attend un ([`needs_signoff`]). Refuse une HEAD détachée. Renvoie le nom
/// de la branche, la sortie de `git commit` et le hash court du commit (None : rien à commiter).
fn add_and_commit(root: &Path, message: &str) -> Result<(String, String, Option<String>), String> {
    let branch = git(root, &["symbolic-ref", "-q", "--short", "HEAD"])?;
    if !branch.ok {
        return Err(ui_err("vcs.detachedHead", json!({})));
    }
    let branch = branch.stdout.trim().to_string();
    git_ok(root, &["add", "-A"])?;
    let staged = !git(root, &["diff", "--cached", "--quiet"])?.ok;
    if !staged {
        return Ok((branch, String::new(), None));
    }
    if message.trim().is_empty() {
        return Err(ui_err("vcs.emptyMessage", json!({})));
    }
    let mut args = vec!["-c", "core.quotepath=false", "commit", "-F", "-"];
    if needs_signoff(root) {
        args.push("--signoff");
    }
    let out = run("git", &args, root, Some(message))?;
    if !out.ok {
        return Err(failed(&out));
    }
    let hash = git_ok(root, &["rev-parse", "--short", "HEAD"])?.trim().to_string();
    Ok((branch, out.raw(), Some(hash)))
}

/// File du Chantier, « un commit par ticket » : tout ajouter et commiter, sans pousser.
/// Renvoie le hash court du commit, ou None s'il n'y avait rien à commiter.
pub fn commit(root: &Path, message: &str) -> Result<Option<String>, String> {
    add_and_commit(root, message).map(|(_, _, hash)| hash)
}

/// « Approuver » : tout ajouter, commiter si besoin, puis pousser. Refuse une HEAD détachée ;
/// jamais de force-push.
pub fn approve(root: &Path, message: &str) -> Result<String, String> {
    let (branch, commit_log, _) = add_and_commit(root, message)?;
    let mut log = String::new();
    if !commit_log.is_empty() {
        log.push_str(&commit_log);
        log.push('\n');
    }
    let out = if verify(root, "@{u}")? {
        git(root, &["push"])?
    } else {
        git(root, &["push", "-u", "origin", &branch])?
    };
    if !out.ok {
        return Err(failed(&out));
    }
    log.push_str(&out.raw());
    Ok(log.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn sh(dir: &Path, args: &[&str]) {
        let out = run("git", args, dir, None).unwrap();
        assert!(out.ok, "git {args:?}: {}", out.raw());
    }

    /// Dépôt avec un distant nu, un premier commit poussé.
    fn repo_with_remote() -> (tempfile::TempDir, std::path::PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let remote = tmp.path().join("remote.git");
        let work = tmp.path().join("work");
        fs::create_dir_all(&remote).unwrap();
        fs::create_dir_all(&work).unwrap();
        sh(&remote, &["init", "-q", "--bare", "-b", "main"]);
        sh(&work, &["init", "-q", "-b", "main"]);
        sh(&work, &["config", "user.email", "t@t"]);
        sh(&work, &["config", "user.name", "t"]);
        sh(&work, &["config", "core.autocrlf", "false"]);
        sh(&work, &["remote", "add", "origin", remote.to_str().unwrap()]);
        fs::write(work.join("a.txt"), "un\ndeux\n").unwrap();
        fs::write(work.join("old.txt"), "vieux\n").unwrap();
        sh(&work, &["add", "-A"]);
        sh(&work, &["commit", "-q", "-m", "init"]);
        sh(&work, &["push", "-q", "-u", "origin", "main"]);
        (tmp, work)
    }

    #[test]
    fn commit_without_push() {
        let (_tmp, work) = repo_with_remote();
        // Rien à commiter.
        assert_eq!(commit(&work, "rien").unwrap(), None);
        // Fichier modifié et fichier non suivi : un commit, rien de poussé.
        fs::write(work.join("a.txt"), "un\ntrois\n").unwrap();
        fs::write(work.join("new.txt"), "neuf\n").unwrap();
        let hash = commit(&work, "04 Ticket\n\nChantier : .scratch/x/issues/04-t.md").unwrap().unwrap();
        assert!(!hash.is_empty());
        let head = git_ok(&work, &["rev-parse", "--short", "HEAD"]).unwrap();
        assert_eq!(head.trim(), hash);
        let msg = git_ok(&work, &["log", "-1", "--format=%B"]).unwrap();
        assert!(msg.starts_with("04 Ticket\n\nChantier : "));
        let ahead = git_ok(&work, &["rev-list", "--count", "@{u}..HEAD"]).unwrap();
        assert_eq!(ahead.trim(), "1");
        assert!(git_ok(&work, &["status", "--porcelain"]).unwrap().trim().is_empty());
        // HEAD détachée : refusé.
        sh(&work, &["checkout", "-q", "--detach"]);
        fs::write(work.join("a.txt"), "autre\n").unwrap();
        assert!(commit(&work, "x").is_err());
    }

    #[test]
    fn commit_signs_off_when_the_repo_expects_it() {
        let signoff = |work: &Path| git_ok(work, &["log", "-1", "--format=%(trailers:key=Signed-off-by,valueonly)"]).unwrap().trim().to_string();
        let ticket = |work: &Path, text: &str| {
            fs::write(work.join("a.txt"), text).unwrap();
            commit(work, "04 Ticket\n\nChantier : .scratch/x/issues/04-t.md").unwrap().unwrap();
        };

        // Aucun usage du sign-off, ou seulement par quelqu'un d'autre : rien d'ajouté.
        let (_tmp, work) = repo_with_remote();
        ticket(&work, "1\n");
        assert_eq!(signoff(&work), "");
        sh(&work, &["-c", "user.name=o", "-c", "user.email=o@o", "commit", "-q", "--allow-empty", "-s", "-m", "autre"]);
        ticket(&work, "2\n");
        assert_eq!(signoff(&work), "");
        // L'utilisateur l'a fait, même avant des commits qui ne l'ont pas : ajouté.
        sh(&work, &["commit", "-q", "--allow-empty", "-s", "-m", "signé"]);
        sh(&work, &["commit", "-q", "--allow-empty", "-m", "oublié"]);
        ticket(&work, "3\n");
        assert_eq!(signoff(&work), "t <t@t>");

        // Exigé par CONTRIBUTING.md, sans historique.
        let (_tmp, work) = repo_with_remote();
        fs::write(work.join("CONTRIBUTING.md"), "Commits need a DCO sign-off: `git commit -s`.\n").unwrap();
        ticket(&work, "1\n");
        assert_eq!(signoff(&work), "t <t@t>");
    }

    #[test]
    fn detects_repo_root_from_subfolder() {
        let (_tmp, work) = repo_with_remote();
        fs::create_dir_all(work.join("sub/deep")).unwrap();
        let r = detect(&work.join("sub/deep")).unwrap();
        assert_eq!(r.kind, Kind::Git);
        assert_eq!(r.root, work);
        assert!(detect(_tmp.path()).is_none() || detect(_tmp.path()).unwrap().root != work);
    }

    #[test]
    fn lists_ahead_commits_uncommitted_and_untracked() {
        let (_tmp, work) = repo_with_remote();
        // Commit en avance sur le distant.
        fs::write(work.join("ahead.txt"), "avance\n").unwrap();
        sh(&work, &["add", "-A"]);
        sh(&work, &["commit", "-q", "-m", "ahead"]);
        // Modifications non commitées, suppression, non suivi, binaire, ignoré.
        fs::write(work.join("a.txt"), "un\nDEUX\n").unwrap();
        fs::remove_file(work.join("old.txt")).unwrap();
        fs::write(work.join("new.txt"), "neuf\n").unwrap();
        fs::write(work.join("img.bin"), [1u8, 0, 2]).unwrap();
        fs::write(work.join(".gitignore"), "ignored.log\n").unwrap();
        fs::write(work.join("ignored.log"), "x").unwrap();

        let files = files(&work, false).unwrap();
        let get = |p: &str| files.iter().find(|f| f.path == p).cloned();
        assert_eq!(get("ahead.txt").unwrap().status, Status::Added);
        let a = get("a.txt").unwrap();
        assert_eq!(a.status, Status::Modified);
        assert!(a.diff.as_ref().unwrap().contains("+DEUX"));
        assert!(a.diff.as_ref().unwrap().starts_with("--- a/a.txt\n+++ b/a.txt\n@@"));
        assert_eq!(get("old.txt").unwrap().status, Status::Deleted);
        assert!(get("new.txt").unwrap().diff.unwrap().contains("+neuf"));
        let img = get("img.bin").unwrap();
        assert!(img.binary && img.diff.is_none());
        assert!(get("ignored.log").is_none());
        assert!(get(".gitignore").is_some());
    }

    #[test]
    fn diff_ignores_user_prefix_settings() {
        for (key, value) in [("diff.mnemonicPrefix", "true"), ("diff.noprefix", "true")] {
            let (_tmp, work) = repo_with_remote();
            sh(&work, &["config", key, value]);
            fs::write(work.join("a.txt"), "un\nDEUX\n").unwrap();
            let files = uncommitted_files(&work, false).unwrap();
            let a = files.iter().find(|f| f.path == "a.txt").unwrap().diff.clone().unwrap();
            assert!(a.contains("@@") && a.contains("+DEUX"), "{key} : {a}");
        }
    }

    #[test]
    fn uncommitted_only_skips_ahead_commits() {
        let (_tmp, work) = repo_with_remote();
        // Ticket précédent : commité, pas poussé.
        fs::write(work.join("ahead.txt"), "avance\n").unwrap();
        fs::write(work.join("a.txt"), "un\nDEUX\n").unwrap();
        sh(&work, &["add", "-A"]);
        sh(&work, &["commit", "-q", "-m", "ticket 1"]);
        // Rien de non commité : rien à relire.
        assert!(uncommitted_files(&work, false).unwrap().is_empty());
        // Ticket en cours : modification, suppression, fichier non suivi.
        fs::write(work.join("a.txt"), "un\nDEUX\ntrois\n").unwrap();
        fs::remove_file(work.join("old.txt")).unwrap();
        fs::write(work.join("new.txt"), "neuf\n").unwrap();

        let files = uncommitted_files(&work, false).unwrap();
        let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["a.txt", "new.txt", "old.txt"]);
        let a = files.iter().find(|f| f.path == "a.txt").unwrap().diff.clone().unwrap();
        assert!(a.contains("+trois") && !a.contains("+DEUX"), "{a}");
        assert_eq!(files.iter().find(|f| f.path == "old.txt").unwrap().status, Status::Deleted);
        // Tout le travail non poussé, lui, contient le ticket précédent.
        assert!(super::files(&work, false).unwrap().iter().any(|f| f.path == "ahead.txt"));
    }

    #[test]
    fn uncommitted_without_any_commit() {
        let tmp = tempfile::tempdir().unwrap();
        sh(tmp.path(), &["init", "-q"]);
        fs::write(tmp.path().join("x.txt"), "x\n").unwrap();
        let files = uncommitted_files(tmp.path(), false).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].status, Status::Added);
    }

    #[test]
    fn no_upstream_without_commits() {
        let tmp = tempfile::tempdir().unwrap();
        sh(tmp.path(), &["init", "-q"]);
        fs::write(tmp.path().join("x.txt"), "x\n").unwrap();
        let files = files(tmp.path(), false).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].status, Status::Added);
    }

    #[test]
    fn refused_repo_reports_git_error() {
        // `.git` présent mais refusé par git (ici un fichier de worktree qui pointe dans le vide).
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join(".git"), "gitdir: introuvable\n").unwrap();
        let err = files(tmp.path(), false).unwrap_err();
        assert!(!err.contains("--no-index"), "{err}");
        // Le texte dépend de la version de git (« gitfile does not point… » depuis les plus récentes).
        let refused = ["not a git repository", "introuvable", "gitfile does not point to a valid repository"];
        assert!(refused.iter().any(|m| err.contains(m)), "{err}");
    }

    #[test]
    fn approve_commits_and_pushes() {
        let (_tmp, work) = repo_with_remote();
        fs::write(work.join("a.txt"), "change\n").unwrap();
        fs::write(work.join("n.txt"), "n\n").unwrap();
        approve(&work, "Mon message\n\nCorps").unwrap();
        assert!(files(&work, false).unwrap().is_empty());
        let log = run("git", &["log", "-1", "--format=%B"], &work, None).unwrap().stdout;
        assert!(log.starts_with("Mon message"));
        // Rien à commiter mais un commit en avance : poussé quand même.
        fs::write(work.join("b.txt"), "b\n").unwrap();
        sh(&work, &["add", "-A"]);
        sh(&work, &["commit", "-q", "-m", "b"]);
        approve(&work, "").unwrap();
        assert!(files(&work, false).unwrap().is_empty());
    }

    #[test]
    fn approve_without_upstream_sets_it() {
        let (_tmp, work) = repo_with_remote();
        sh(&work, &["checkout", "-q", "-b", "feature"]);
        fs::write(work.join("f.txt"), "f\n").unwrap();
        approve(&work, "feature").unwrap();
        assert!(verify(&work, "@{u}").unwrap());
    }

    #[test]
    fn approve_refuses_detached_head_and_empty_message() {
        let (_tmp, work) = repo_with_remote();
        fs::write(work.join("a.txt"), "change\n").unwrap();
        assert!(approve(&work, "  ").unwrap_err().contains("vcs.emptyMessage"));
        sh(&work, &["checkout", "-q", "--detach"]);
        assert!(approve(&work, "m").unwrap_err().contains("vcs.detachedHead"));
    }

    #[test]
    fn base_file_writes_base_bytes() {
        let (tmp, work) = repo_with_remote();
        let old: Vec<u8> = vec![0, 1, 2, 0xFF, b'\r', b'\n', 0, 7];
        fs::create_dir_all(work.join("Content/BP")).unwrap();
        fs::write(work.join("Content/BP/Hero.uasset"), &old).unwrap();
        sh(&work, &["add", "-A"]);
        sh(&work, &["commit", "-q", "-m", "bp"]);
        sh(&work, &["push", "-q"]);
        // Commit en avance, puis modification non commitée : la base reste le distant.
        fs::write(work.join("Content/BP/Hero.uasset"), [9u8, 0, 9]).unwrap();
        sh(&work, &["commit", "-q", "-am", "ahead"]);
        fs::write(work.join("Content/BP/Hero.uasset"), [8u8, 0, 8, 8]).unwrap();
        fs::write(work.join("new.bin"), [1u8, 0]).unwrap();
        fs::remove_file(work.join("old.txt")).unwrap();

        let dest = tmp.path().join("diff/conv");
        let short = git_ok(&work, &["rev-parse", "--short", "@{u}"]).unwrap().trim().to_string();
        let p = base_file(&work, "Content/BP/Hero.uasset", &dest).unwrap();
        assert_eq!(p, dest.join(format!("Hero#{short}.uasset")));
        assert_eq!(fs::read(&p).unwrap(), old);
        // Réécrit à chaque appel.
        fs::write(&p, b"x").unwrap();
        assert_eq!(fs::read(base_file(&work, "Content/BP/Hero.uasset", &dest).unwrap()).unwrap(), old);

        assert!(base_file(&work, "new.bin", &dest).unwrap_err().contains("vcs.noBaseFile"));
        assert!(base_file(&work, "old.txt", &dest).unwrap_err().contains("vcs.noBaseFile"));
    }

    #[test]
    fn parsers() {
        assert_eq!(parse_name_status("M\0a b.rs\0D\0c\0"), vec![(Status::Modified, "a b.rs".into()), (Status::Deleted, "c".into())]);
        assert!(parse_numstat_binaries("1\t2\tx\0-\t-\timg.png\0").contains("img.png"));
        let chunks = split_diff("diff --git a/x y b/x y\nindex 1\n@@ -1 +1 @@\n-a\n+b\ndiff --git a/z b/z\n@@ x\n");
        assert_eq!(chunks.len(), 2);
        assert_eq!(chunks[0].0, "x y");
        assert!(chunks[0].1.contains("+b"));
    }
}

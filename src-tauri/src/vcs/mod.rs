//! Gestion de versions (git, Perforce) faite par l'app, jamais par l'agent (ADR 0005).
//!
//! - Détection par projet : `.git` dans un dossier parent → git ; sinon un workspace p4 qui
//!   couvre le dossier → p4 ; sinon aucune. Corrigeable dans les préférences du projet
//!   (`ProjectPrefs::vcs`).
//! - **Changelist cible** : ce que relit une review et ce que pousse « Approuver ». En git, tout
//!   le travail non poussé de la branche (modifications non commitées, fichiers non suivis et
//!   non ignorés, commits en avance sur le distant) ; en p4, une changelist en attente.
//! - Jamais de force-push, de rebase, de merge, ni de mot de passe : une erreur renvoie la
//!   sortie brute.

pub mod changelist;
pub mod diff;
pub mod git;
pub mod p4;

use crate::ui_error::ui_err;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;

/// Gestionnaire de versions d'un projet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Hash)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Git,
    P4,
    None,
}

/// Dépôt détecté pour un dossier.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repo {
    pub kind: Kind,
    /// git : racine du dépôt ; p4 : dossier du projet (les chemins sont relatifs à ce dossier).
    pub root: PathBuf,
    /// p4 : nom du workspace et de l'utilisateur.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
}

impl Repo {
    pub fn none(dir: &Path) -> Self {
        Self { kind: Kind::None, root: dir.to_path_buf(), client: None, user: None }
    }
}

/// État d'un fichier de la changelist cible.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Modified,
    Added,
    Deleted,
}

/// Un fichier de la changelist cible, avec son diff unifié (absent pour un binaire).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    /// Chemin relatif à la racine, séparateurs `/`.
    pub path: String,
    pub status: Status,
    pub binary: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diff: Option<String>,
    /// Diff à afficher quand il diffère du diff brut (blancs ignorés, fichier entier). Le diff
    /// brut reste celui du reviewer et des instantanés.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    /// Les seuls changements du fichier sont des blancs (visible quand ils sont ignorés).
    pub ws_only: bool,
}

/// Une changelist p4 en attente.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changelist {
    /// Numéro, ou `default`.
    pub change: String,
    pub description: String,
}

/// Un fichier modifié sur le disque mais ouvert dans aucune changelist (p4 `reconcile -n`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LooseFile {
    pub path: String,
    /// Chemin local complet, à renvoyer pour l'ajouter.
    pub local_path: String,
    pub status: Status,
}

// ---------------------------------------------------------------------------
// Lancement des commandes
// ---------------------------------------------------------------------------

/// Sortie d'une commande.
#[derive(Debug, Clone, Default)]
pub struct Output {
    pub ok: bool,
    pub stdout: String,
    pub stderr: String,
}

impl Output {
    /// Texte à montrer à l'utilisateur en cas d'erreur.
    pub fn raw(&self) -> String {
        let s = format!("{}\n{}", self.stdout.trim(), self.stderr.trim());
        s.trim().to_string()
    }
}

/// Lance `program args` dans `cwd`, sans fenêtre, avec `stdin` éventuel.
pub fn run(program: &str, args: &[&str], cwd: &Path, stdin: Option<&str>) -> Result<Output, String> {
    let mut cmd = Command::new(program);
    // `p4` cherche son `P4CONFIG` à partir de `PWD` s'il existe (hérité d'un shell), pas du
    // dossier courant réel.
    cmd.args(args)
        .current_dir(cwd)
        .env("PWD", cwd)
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| ui_err("vcs.launchFailed", json!({ "program": program, "detail": e.to_string() })))?;
    if let Some(data) = stdin {
        use std::io::Write;
        if let Some(mut s) = child.stdin.take() {
            let data = data.to_string();
            std::thread::spawn(move || {
                let _ = s.write_all(data.as_bytes());
            });
        }
    }
    let out = child.wait_with_output().map_err(|e| ui_err("vcs.launchFailed", json!({ "program": program, "detail": e.to_string() })))?;
    Ok(Output {
        ok: out.status.success(),
        stdout: String::from_utf8_lossy(&out.stdout).replace("\r\n", "\n"),
        stderr: String::from_utf8_lossy(&out.stderr).replace("\r\n", "\n"),
    })
}

/// Erreur d'une commande, montrée telle quelle.
pub fn failed(out: &Output) -> String {
    ui_err("vcs.commandFailed", json!({ "detail": out.raw() }))
}

// ---------------------------------------------------------------------------
// Détection
// ---------------------------------------------------------------------------

/// Détecte le gestionnaire de versions de `dir`. `forced` : choix de l'utilisateur dans les
/// préférences du projet (`None` : détection automatique).
pub fn detect(dir: &Path, forced: Option<Kind>) -> Repo {
    match forced {
        Some(Kind::None) => Repo::none(dir),
        Some(Kind::Git) => git::detect(dir).unwrap_or_else(|| Repo::none(dir)),
        Some(Kind::P4) => p4::detect(dir).unwrap_or_else(|| Repo::none(dir)),
        // Un `.git` que git refuse (ex. égaré dans un workspace Perforce) ne masque pas p4.
        None => git::detect(dir)
            .filter(|r| git::usable(&r.root))
            .or_else(|| p4::detect(dir))
            .unwrap_or_else(|| Repo::none(dir)),
    }
}

/// Détections déjà faites, par dossier et choix forcé (`p4` interroge le serveur : on ne le
/// refait pas à chaque appel).
#[derive(Default)]
pub struct VcsCache {
    repos: Mutex<HashMap<(String, Option<Kind>), Repo>>,
}

impl VcsCache {
    pub fn get(&self, dir: &Path, forced: Option<Kind>) -> Repo {
        let key = (dir.to_string_lossy().to_lowercase(), forced);
        if let Some(r) = self.repos.lock().unwrap().get(&key) {
            return r.clone();
        }
        let repo = detect(dir, forced);
        self.repos.lock().unwrap().insert(key, repo.clone());
        repo
    }

    /// Oublie les détections (le choix de l'utilisateur a changé, ou « Redétecter »).
    pub fn clear(&self) {
        self.repos.lock().unwrap().clear();
    }
}

// ---------------------------------------------------------------------------
// Opérations, quel que soit le gestionnaire
// ---------------------------------------------------------------------------

/// Fichiers de la changelist cible et leur diff. `change` : changelist p4 (ignorée en git).
pub fn files(repo: &Repo, change: Option<&str>) -> Result<Vec<FileDiff>, String> {
    files_with(repo, change, false)
}

fn files_with(repo: &Repo, change: Option<&str>, ignore_ws: bool) -> Result<Vec<FileDiff>, String> {
    match repo.kind {
        Kind::Git => git::files(&repo.root, ignore_ws),
        Kind::P4 => p4::files(repo, change.unwrap_or("default"), ignore_ws),
        Kind::None => Ok(Vec::new()),
    }
}

/// Comme [`files`], avec en plus le diff à afficher (`view`) : blancs ignorés et/ou fichiers de
/// `full` étendus à tout leur contenu. Le diff brut (`diff`) n'est jamais modifié.
pub fn files_view(repo: &Repo, change: Option<&str>, ignore_ws: bool, full: &[String]) -> Result<Vec<FileDiff>, String> {
    let mut raw = files(repo, change)?;
    if !ignore_ws && full.is_empty() {
        return Ok(raw);
    }
    let filtered = if ignore_ws { Some(files_with(repo, change, true)?) } else { None };
    for f in raw.iter_mut().filter(|f| !f.binary) {
        let mut view = match &filtered {
            Some(list) => list.iter().find(|g| g.path == f.path).and_then(|g| g.diff.clone()).unwrap_or_default(),
            None => f.diff.clone().unwrap_or_default(),
        };
        if filtered.is_some() {
            f.ws_only = diff::has_hunks(f.diff.as_deref().unwrap_or("")) && !diff::has_hunks(&view);
        }
        if f.status == Status::Modified && full.contains(&f.path) {
            if let Ok(bytes) = std::fs::read(repo.root.join(&f.path)) {
                view = diff::expand_full(&f.path, &view, &String::from_utf8_lossy(&bytes));
            }
        }
        f.view = Some(view);
    }
    Ok(raw)
}

/// Diff complet de la changelist cible, pour le reviewer : les diffs des fichiers texte, puis la
/// liste des binaires.
pub fn full_diff(diffs: &[FileDiff]) -> String {
    let mut s = String::new();
    for f in diffs.iter().filter(|f| !f.binary) {
        if let Some(d) = &f.diff {
            s.push_str(d);
            if !d.ends_with('\n') {
                s.push('\n');
            }
        }
    }
    let binaries: Vec<&FileDiff> = diffs.iter().filter(|f| f.binary).collect();
    if !binaries.is_empty() {
        s.push_str("\n# Fichiers binaires (non comparés)\n");
        for f in binaries {
            s.push_str(&format!("# {:?} {}\n", f.status, f.path));
        }
    }
    s
}

/// Pousse (git) ou soumet (p4) la changelist cible, avec `message` comme message de commit ou
/// description. Renvoie la sortie des commandes.
pub fn approve(repo: &Repo, change: Option<&str>, message: &str) -> Result<String, String> {
    match repo.kind {
        Kind::Git => git::approve(&repo.root, message),
        Kind::P4 => p4::submit(repo, change.unwrap_or("default"), message),
        Kind::None => Ok(String::new()),
    }
}

/// Chemin relatif à `root`, séparateurs `/` ; le chemin complet s'il est en dehors.
pub fn relative(root: &Path, path: &Path) -> String {
    let norm = |p: &Path| p.to_string_lossy().replace('\\', "/");
    let (r, p) = (norm(root), norm(path));
    let r = r.trim_end_matches('/');
    if p.len() > r.len() && p[..r.len()].eq_ignore_ascii_case(r) && p.as_bytes()[r.len()] == b'/' {
        p[r.len() + 1..].to_string()
    } else {
        p
    }
}

// ---------------------------------------------------------------------------
// Commandes Tauri
// ---------------------------------------------------------------------------

pub mod commands {
    use super::*;
    use tauri::{AppHandle, Manager};

    /// Choix forcé dans les préférences du projet dont `path` est le dossier.
    fn forced(app: &AppHandle, path: &str) -> Option<Kind> {
        let key = crate::sessions::encode_project_path(path);
        let state = app.state::<crate::AppState>();
        let cfg = state.config.lock().unwrap();
        cfg.projects.get(&key).and_then(|p| p.vcs).or_else(|| {
            // Conversation de worktree : préférences du projet parent.
            crate::worktrees::detect(path)
                .and_then(|(parent, _)| cfg.projects.get(&crate::sessions::encode_project_path(&parent)).and_then(|p| p.vcs))
        })
    }

    pub fn repo(app: &AppHandle, path: &str) -> Repo {
        app.state::<VcsCache>().get(Path::new(path), forced(app, path))
    }

    #[tauri::command(async)]
    pub fn vcs_detect(app: AppHandle, path: String, refresh: bool) -> Repo {
        if refresh {
            app.state::<VcsCache>().clear();
        }
        repo(&app, &path)
    }

    /// `ignore_ws` / `full` : voir [`files_view`] (absents : diff brut seul).
    #[tauri::command(async)]
    pub fn vcs_files(
        app: AppHandle,
        path: String,
        change: Option<String>,
        ignore_ws: Option<bool>,
        full: Option<Vec<String>>,
    ) -> Result<Vec<FileDiff>, String> {
        files_view(&repo(&app, &path), change.as_deref(), ignore_ws.unwrap_or(false), &full.unwrap_or_default())
    }

    #[tauri::command(async)]
    pub fn vcs_pending_changelists(app: AppHandle, path: String) -> Result<Vec<Changelist>, String> {
        let r = repo(&app, &path);
        if r.kind != Kind::P4 {
            return Ok(Vec::new());
        }
        p4::pending(&r)
    }

    #[tauri::command(async)]
    pub fn vcs_out_of_changelist(app: AppHandle, path: String) -> Result<Vec<LooseFile>, String> {
        let r = repo(&app, &path);
        if r.kind != Kind::P4 {
            return Ok(Vec::new());
        }
        p4::loose_files(&r)
    }

    #[tauri::command(async)]
    pub fn vcs_add_to_changelist(app: AppHandle, path: String, change: String, files: Vec<String>) -> Result<(), String> {
        let r = repo(&app, &path);
        if r.kind != Kind::P4 {
            return Ok(());
        }
        p4::add_to_changelist(&r, &change, &files)
    }

    /// Changelist de conversation (p4), si elle existe.
    #[tauri::command]
    pub fn vcs_conversation_changelist(app: AppHandle, session_id: String) -> Option<String> {
        changelist::changelist_of(&app.state::<crate::AppState>().paths.app_dir, &session_id)
    }

    #[tauri::command(async)]
    pub fn vcs_approve(app: AppHandle, path: String, change: Option<String>, message: String) -> Result<String, String> {
        approve(&repo(&app, &path), change.as_deref(), &message)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_detection_skips_refused_git() {
        // `.git` que git refuse : la détection automatique ne retient pas git.
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(tmp.path().join(".git"), "gitdir: introuvable\n").unwrap();
        assert_ne!(detect(tmp.path(), None).kind, Kind::Git);
        // Forcé par l'utilisateur : son choix est respecté.
        assert_eq!(detect(tmp.path(), Some(Kind::Git)).kind, Kind::Git);
    }

    #[test]
    fn relative_paths() {
        assert_eq!(relative(Path::new("C:\\a\\b"), Path::new("C:\\a\\b\\c\\d.rs")), "c/d.rs");
        assert_eq!(relative(Path::new("c:/a/b/"), Path::new("C:\\A\\B\\x")), "x");
        assert_eq!(relative(Path::new("C:\\a\\b"), Path::new("C:\\a\\bc\\x")), "C:/a/bc/x");
    }

    #[test]
    fn full_diff_lists_binaries_after_text() {
        let d = vec![
            FileDiff { path: "a.png".into(), status: Status::Added, binary: true, diff: None, view: None, ws_only: false },
            FileDiff {
                path: "b.rs".into(),
                status: Status::Modified,
                binary: false,
                diff: Some("--- a/b.rs\n+++ b/b.rs\n".into()),
                view: None,
                ws_only: false,
            },
        ];
        let s = full_diff(&d);
        assert!(s.starts_with("--- a/b.rs"));
        assert!(s.contains("# Added a.png"));
    }
}

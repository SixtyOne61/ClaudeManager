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
pub mod external;
pub mod git;
pub mod p4;
pub mod ticket;
pub mod unreal;
pub mod worktree;

use crate::ui_error::ui_err;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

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
    /// Fichier modifié qu'un outil de diff externe du projet sait ouvrir (renseigné par
    /// `vcs_files`, voir [`external`]).
    pub external_diff: bool,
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

/// Lance `program args` dans `cwd`, sans fenêtre, avec `stdin` éventuel (voir
/// [`crate::process::output`]). Sortie brute, en octets.
pub fn run_bytes(program: &str, args: &[&str], cwd: &Path, stdin: Option<&str>) -> Result<std::process::Output, String> {
    crate::process::output(program, args, cwd, stdin).map_err(|e| ui_err("vcs.launchFailed", json!({ "program": program, "detail": e.to_string() })))
}

/// [`run_bytes`], sortie en texte.
pub fn run(program: &str, args: &[&str], cwd: &Path, stdin: Option<&str>) -> Result<Output, String> {
    let out = run_bytes(program, args, cwd, stdin)?;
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

/// Durée de vie d'une détection « aucun gestionnaire » : elle peut venir d'un échec passager
/// (`p4 info` sans réseau, serveur lent).
const NONE_TTL: Duration = Duration::from_secs(60);

type CacheKey = (String, Option<Kind>);

/// Détections déjà faites, par dossier et choix forcé (`p4` interroge le serveur : on ne le
/// refait pas à chaque appel).
#[derive(Default)]
pub struct VcsCache {
    /// Par (dossier, choix forcé) : détection et son heure.
    repos: Mutex<HashMap<CacheKey, (Repo, Instant)>>,
}

impl VcsCache {
    pub fn get(&self, dir: &Path, forced: Option<Kind>) -> Repo {
        let key = (dir.to_string_lossy().to_lowercase(), forced);
        if let Some((r, at)) = self.repos.lock().unwrap().get(&key)
            && (r.kind != Kind::None || forced == Some(Kind::None) || at.elapsed() < NONE_TTL)
        {
            return r.clone();
        }
        let repo = detect(dir, forced);
        self.repos.lock().unwrap().insert(key, (repo.clone(), Instant::now()));
        repo
    }

    /// Oublie les détections (le choix de l'utilisateur a changé, ou « Redétecter »).
    pub fn clear(&self) {
        self.repos.lock().unwrap().clear();
    }
}

/// Part du travail à relire.
pub enum Scope {
    /// Toute la changelist cible.
    All,
    /// En git, seulement les changements non commités au lieu de tout le travail non poussé
    /// (review de la file du Chantier) ; sans effet en p4.
    Uncommitted,
    /// En p4, seulement le travail d'un ticket du Chantier, depuis sa photo de départ.
    /// `edited` : fichiers modifiés par sa conversation. Sans effet en git.
    Ticket { base: ticket::Base, edited: Vec<String> },
    /// En p4, les Changements d'une conversation (voir [`p4::conversation_files`]). Sans effet en git.
    Conversation { base: Option<ticket::Base>, edited: Vec<String> },
}

/// Fichiers de la changelist cible et leur diff. `change` : changelist p4 (ignorée en git).
pub fn files(repo: &Repo, change: Option<&str>, scope: &Scope) -> Result<Vec<FileDiff>, String> {
    files_with(repo, change, scope, false)
}

fn files_with(repo: &Repo, change: Option<&str>, scope: &Scope, ignore_ws: bool) -> Result<Vec<FileDiff>, String> {
    match repo.kind {
        Kind::Git if matches!(scope, Scope::Uncommitted) => git::uncommitted_files(&repo.root, ignore_ws),
        Kind::Git => git::files(&repo.root, ignore_ws),
        Kind::P4 => match scope {
            Scope::Ticket { base, edited } => p4::ticket_files(repo, change.unwrap_or("default"), base, edited, ignore_ws),
            Scope::Conversation { base, edited } => p4::conversation_files(repo, change, base.as_ref(), edited, ignore_ws),
            _ => p4::files(repo, change.unwrap_or("default"), ignore_ws),
        },
        Kind::None => Ok(Vec::new()),
    }
}

/// Comme [`files`], avec en plus le diff à afficher (`view`) : blancs ignorés et/ou fichiers de
/// `full` étendus à tout leur contenu. Le diff brut (`diff`) n'est jamais modifié.
pub fn files_view(repo: &Repo, change: Option<&str>, scope: &Scope, ignore_ws: bool, full: &[String]) -> Result<Vec<FileDiff>, String> {
    let mut raw = files(repo, change, scope)?;
    if !ignore_ws && full.is_empty() {
        return Ok(raw);
    }
    let filtered = if ignore_ws { Some(files_with(repo, change, scope, true)?) } else { None };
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

/// File du Chantier, « un commit par ticket » : tout ajouter et commiter, sans pousser (git
/// seulement). Renvoie le hash court, ou None s'il n'y avait rien à commiter.
pub fn commit(repo: &Repo, message: &str) -> Result<Option<String>, String> {
    match repo.kind {
        Kind::Git => git::commit(&repo.root, message),
        _ => Err(ui_err("vcs.notGit", json!({}))),
    }
}

/// Version de base d'un fichier **modifié** de la changelist cible (`rel_path` : relatif à la
/// racine, séparateurs `/`), pour un outil de diff externe (ADR 0006) : p4 `#have`, git la base du
/// diff de la review. Écrite dans `dest_dir` (créé au besoin) sous `<nom>#<rev>.<ext>`, réécrite
/// à chaque appel ; renvoie son chemin. Fichier ajouté ou supprimé, ou pas de gestionnaire de
/// versions : erreur.
pub fn base_file(repo: &Repo, rel_path: &str, dest_dir: &Path) -> Result<PathBuf, String> {
    match repo.kind {
        Kind::Git => git::base_file(&repo.root, rel_path, dest_dir),
        Kind::P4 => p4::base_file(repo, rel_path, dest_dir),
        Kind::None => Err(ui_err("vcs.noVcs", json!({}))),
    }
}

/// Crée `dest_dir` au besoin et rend modifiable un fichier « avant » déjà présent, avant de le
/// réécrire.
fn prepare_base(dest: &Path) -> Result<(), String> {
    if let Some(dir) = dest.parent() {
        std::fs::create_dir_all(dir).map_err(|e| ui_err("vcs.writeFailed", json!({ "detail": e.to_string() })))?;
    }
    make_writable(dest);
    Ok(())
}

/// Nom du fichier « avant » : `<nom>#<rev>.<ext>` (`#rev` sert d'étiquette de révision à
/// l'outil de diff, ex. Unreal).
pub fn base_name(rel_path: &str, rev: &str) -> String {
    let name = rel_path.rsplit(['/', '\\']).next().unwrap_or(rel_path);
    match name.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => format!("{stem}#{rev}.{ext}"),
        _ => format!("{name}#{rev}"),
    }
}

/// Retire la lecture seule d'un fichier s'il existe (p4 écrit ses fichiers en lecture seule).
fn make_writable(path: &Path) {
    if let Ok(meta) = std::fs::metadata(path) {
        let mut perms = meta.permissions();
        if perms.readonly() {
            #[allow(clippy::permissions_set_readonly_false)]
            perms.set_readonly(false);
            let _ = std::fs::set_permissions(path, perms);
        }
    }
}

/// Écrit `bytes` dans `path`, en remplaçant un fichier existant.
pub fn write_base(path: &Path, bytes: &[u8]) -> Result<PathBuf, String> {
    prepare_base(path)?;
    std::fs::write(path, bytes).map_err(|e| ui_err("vcs.writeFailed", json!({ "detail": e.to_string() })))?;
    Ok(path.to_path_buf())
}

/// Chemin relatif à `root`, séparateurs `/` ; le chemin complet s'il est en dehors.
pub fn relative(root: &Path, path: &Path) -> String {
    let norm = |p: &Path| p.to_string_lossy().replace('\\', "/");
    let (r, p) = (norm(root), norm(path));
    match strip_dir_prefix(&p, r.trim_end_matches('/')) {
        Some(rest) => rest.to_string(),
        None => p,
    }
}

/// Reste de `path` après `dir/`, la casse ignorée (ASCII) ; `None` si `path` n'est pas sous `dir`.
/// Sans découper au milieu d'un caractère UTF-8.
pub fn strip_dir_prefix<'a>(path: &'a str, dir: &str) -> Option<&'a str> {
    let head = path.get(..dir.len())?;
    head.eq_ignore_ascii_case(dir).then(|| path[dir.len()..].strip_prefix('/')).flatten()
}

/// Préférence `get` du projet dont `path` est le dossier, sinon du projet parent d'un worktree.
pub fn project_pref<T>(cfg: &crate::config::Config, path: &str, get: impl Fn(&crate::config::ProjectPrefs) -> Option<T>) -> Option<T> {
    let of = |dir: &str| cfg.projects.get(&crate::sessions::encode_project_path(dir)).and_then(&get);
    of(path).or_else(|| crate::worktrees::detect(path).and_then(|(parent, _)| of(&parent)))
}

pub mod commands {
    use super::*;
    use crate::changes_read::{of_review, Marks};
    use crate::changes_triage::{for_review, ReviewFile};
    use tauri::{AppHandle, Manager};

    /// Préférence `get` du projet dont `path` est le dossier ; pour une conversation de
    /// worktree qui n'en a pas, celle du projet parent.
    fn project_pref<T>(app: &AppHandle, path: &str, get: impl Fn(&crate::config::ProjectPrefs) -> Option<T>) -> Option<T> {
        let state = app.state::<crate::AppState>();
        let cfg = state.config.lock().unwrap();
        super::project_pref(&cfg, path, get)
    }

    /// Choix forcé dans les préférences du projet dont `path` est le dossier.
    fn forced(app: &AppHandle, path: &str) -> Option<Kind> {
        project_pref(app, path, |p| p.vcs)
    }

    /// Outils de diff externes du projet dont `path` est le dossier (vide : aucun).
    pub fn diff_tools(app: &AppHandle, path: &str) -> Vec<crate::config::ExternalDiffTool> {
        project_pref(app, path, |p| Some(p.external_diff_tools.clone()).filter(|t| !t.is_empty())).unwrap_or_default()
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

    /// File du Chantier : commit sans push de tout le travail du dossier `path` (voir [`commit`]).
    #[tauri::command(async)]
    pub fn vcs_commit(app: AppHandle, path: String, message: String) -> Result<Option<String>, String> {
        commit(&repo(&app, &path), &message)
    }

    /// Travail du ticket de la conversation `author_id` (toute la changelist si elle n'a pas de
    /// photo de départ).
    pub fn ticket_scope(app: &AppHandle, author_id: &str, cwd: &str) -> Scope {
        let state = app.state::<crate::AppState>();
        match ticket::base_of(&state.paths.app_dir, author_id) {
            Some(base) => {
                let edited = crate::conversation::locate(state.scanner.root(), author_id, Some(cwd)).map(|t| changelist::edited_files(&t)).unwrap_or_default();
                Scope::Ticket { base, edited }
            }
            None => Scope::All,
        }
    }

    /// Avant le premier message d'une conversation lancée pour un ticket du Chantier : changelist
    /// du lot et photo de départ (voir [`ticket::prepare`]). `previous` : conversation précédente
    /// du même ticket.
    #[tauri::command(async)]
    pub fn vcs_prepare_ticket(app: AppHandle, path: String, session_id: String, lot: String, lot_title: String, previous: Option<String>) -> Result<(), String> {
        let r = repo(&app, &path);
        ticket::prepare(&app.state::<crate::AppState>().paths.app_dir, &r, &session_id, &path, &lot, &lot_title, previous.as_deref(), crate::fsutil::now_ms())
    }

    /// Hand off, avant le lancement de la suite : voir [`changelist::inherit`],
    /// [`crate::checks::turn::inherit`] et [`crate::turn_photo::inherit`].
    #[tauri::command(async)]
    pub fn vcs_inherit_changelist(app: AppHandle, parent_id: String, successor_id: String) {
        let app_dir = &app.state::<crate::AppState>().paths.app_dir;
        changelist::inherit(app_dir, &parent_id, &successor_id);
        crate::checks::turn::inherit(app_dir, &parent_id, &successor_id);
        crate::turn_photo::inherit(app_dir, &parent_id, &successor_id);
    }

    /// `ignore_ws` / `full` : voir [`files_view`] (absents : diff brut seul). `uncommitted` : voir
    /// [`Scope`] (absent : tout le travail non poussé). `author_id` : auteur de la review, dont on
    /// ne veut que le travail du ticket si `ticket_only` (p4). Fichiers dans l'ordre de lecture,
    /// voir [`crate::changes_triage::for_review`].
    #[allow(clippy::too_many_arguments)]
    #[tauri::command(async)]
    pub fn vcs_files(
        app: AppHandle,
        path: String,
        change: Option<String>,
        uncommitted: Option<bool>,
        author_id: String,
        ticket_only: bool,
        ignore_ws: Option<bool>,
        full: Option<Vec<String>>,
    ) -> Result<Vec<ReviewFile>, String> {
        let scope = if ticket_only {
            ticket_scope(&app, &author_id, &path)
        } else if uncommitted.unwrap_or(false) {
            Scope::Uncommitted
        } else {
            Scope::All
        };
        let repo = repo(&app, &path);
        let mut list = files_view(&repo, change.as_deref(), &scope, ignore_ws.unwrap_or(false), &full.unwrap_or_default())?;
        let tools = diff_tools(&app, &path);
        for f in list.iter_mut() {
            f.external_diff = f.status == Status::Modified && crate::config::tool_for(&tools, &f.path).is_some();
        }
        let marks = of_review(&app.state::<crate::AppState>().paths.app_dir, &author_id);
        Ok(for_review(&repo, list, &Marks::load(marks.as_deref())))
    }

    /// « Ouvrir le diff » : ouvre `file` (chemin d'un fichier modifié de la changelist cible)
    /// avec l'outil de diff externe du projet (voir [`external::open`]). `session_id` :
    /// conversation de l'auteur, dont le dossier temporaire reçoit la version de base.
    #[tauri::command(async)]
    pub fn vcs_open_external_diff(app: AppHandle, path: String, session_id: String, file: String) -> Result<(), String> {
        let r = repo(&app, &path);
        let app_dir = &app.state::<crate::AppState>().paths.app_dir;
        // Review du ticket seul : comparé à son départ, comme le diff affiché.
        let before = crate::review::state::load(app_dir, &session_id)
            .filter(|rv| rv.ticket_only == Some(true))
            .and_then(|_| ticket::base_of(app_dir, &session_id)?.copy_of(&r.root.join(&file).to_string_lossy()));
        external::open(&diff_tools(&app, &path), &r, Path::new(&path), &session_id, &file, before.as_deref())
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
        assert_eq!(relative(Path::new("D:/ws/Gab"), Path::new("D:/ws/Gaé/x")), "D:/ws/Gaé/x");
    }

    #[test]
    fn base_file_names_and_no_vcs() {
        assert_eq!(base_name("Content/BP/Hero.uasset", "3"), "Hero#3.uasset");
        assert_eq!(base_name("a.b/Makefile", "abc1234"), "Makefile#abc1234");
        assert_eq!(base_name(".gitignore", "1"), ".gitignore#1");
        assert_eq!(base_name("x.tar.gz", "2"), "x.tar#2.gz");
        let tmp = tempfile::tempdir().unwrap();
        let err = base_file(&Repo::none(tmp.path()), "a.uasset", &tmp.path().join("d")).unwrap_err();
        assert!(err.contains("vcs.noVcs"), "{err}");
    }

    #[test]
    fn full_diff_lists_binaries_after_text() {
        let d = vec![
            FileDiff { path: "a.png".into(), status: Status::Added, binary: true, diff: None, view: None, ws_only: false, external_diff: false },
            FileDiff {
                path: "b.rs".into(),
                status: Status::Modified,
                binary: false,
                diff: Some("--- a/b.rs\n+++ b/b.rs\n".into()),
                view: None,
                ws_only: false,
                external_diff: false,
            },
        ];
        let s = full_diff(&d);
        assert!(s.starts_with("--- a/b.rs"));
        assert!(s.contains("# Added a.png"));
    }
}

//! Tâches planifiées (voir .scratch/taches-planifiees/spec.md et ADR 0016).
//!
//! L'interface décide de tout (src/modules/scheduledTasks/) ; ici, l'enregistrement des tâches
//! et de leurs exécutions dans `scheduled-tasks.json` du dossier de l'app, à part de
//! `config.json` pour la même raison que `queues.json` (voir chantier_queue.rs). Le contenu est
//! opaque pour le backend (JSON écrit et relu tel quel).
//!
//! Pour une exécution, aussi :
//! - [`last_message`] : le compte rendu, c'est-à-dire le dernier message de Claude ;
//! - [`git_state`] puis [`git_changes`] : fichiers changés pendant une exécution qui ne devait pas
//!   y toucher ;
//! - `scheduled_worktree_*` : worktree d'une exécution *Modifier le code* (voir vcs/worktree.rs).

use crate::jsonl::{str_at, Lines};
use crate::vcs::git;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

/// Réglages du module Tâches planifiées (`Config::modules.scheduled_tasks`).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct ScheduledTasksSettings {
    /// Module activé (désactivé par défaut). Désactivé, les tâches sont conservées.
    pub enabled: bool,
}

fn file(app_dir: &Path) -> PathBuf {
    app_dir.join("scheduled-tasks.json")
}

/// Contenu enregistré (null : aucun). Un fichier qui n'est pas du JSON est d'abord copié à part
/// (`scheduled-tasks.json.bad-<date>`), pour que le prochain enregistrement ne l'écrase pas sans
/// trace. Erreur si le fichier existe mais ne peut pas être lu (verrouillé un instant).
pub fn load(app_dir: &Path) -> Result<Value, String> {
    let path = file(app_dir);
    let bytes = match std::fs::read(&path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Value::Null),
        Err(e) => return Err(crate::ui_error::ui_err("scheduledTasks.loadFailed", json!({ "detail": e.to_string() }))),
    };
    Ok(serde_json::from_slice(&bytes).unwrap_or_else(|_| {
        crate::config::backup_unreadable(&path);
        Value::Null
    }))
}

pub fn save(app_dir: &Path, value: &Value) -> Result<(), String> {
    let failed = |detail: String| crate::ui_error::ui_err("scheduledTasks.saveFailed", json!({ "detail": detail }));
    let text = serde_json::to_string_pretty(value).map_err(|e| failed(e.to_string()))?;
    crate::fsutil::write_atomic(&file(app_dir), text.as_bytes()).map_err(|e| failed(e.to_string()))
}

/// Dernier message de Claude, tel quel. `None` : il n'a rien écrit depuis le dernier message reçu ou
/// son dernier appel d'outil (ou la fin du fichier n'est pas encore écrite), ou c'est une erreur d'API.
///
/// Claude Code écrit une ligne par bloc d'un message, avec le même `message.id`.
pub fn last_message(transcript: &Path) -> Option<String> {
    let mut lines = Lines::open(transcript)?;
    let mut id: Option<String> = None;
    let mut texts: Vec<String> = Vec::new();
    while let Some((_, _, line)) = lines.next_line() {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let flag = |k: &str| v.get(k).and_then(Value::as_bool) == Some(true);
        if flag("isSidechain") {
            continue;
        }
        match str_at(&v, "type") {
            Some("user") if !flag("isMeta") => texts.clear(),
            Some("assistant") => {
                let Some(message) = v.get("message") else { continue };
                let this = str_at(message, "id").map(str::to_string);
                if this.is_none() || this != id {
                    texts.clear();
                }
                id = this;
                if flag("isApiErrorMessage") {
                    continue;
                }
                for block in message.get("content").and_then(Value::as_array).into_iter().flatten() {
                    match str_at(block, "type") {
                        Some("text") => texts.extend(str_at(block, "text").map(str::to_string)),
                        Some("tool_use") => texts.clear(),
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }
    let text = texts.join("\n\n");
    (!text.trim().is_empty()).then_some(text)
}

/// État git d'un projet, gardé par l'interface pendant une exécution.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GitState {
    repo: PathBuf,
    /// `None` : dépôt sans commit.
    head: Option<String>,
    /// Fichiers modifiés, supprimés ou non suivis (non ignorés), avec l'empreinte de leur contenu.
    files: BTreeMap<String, String>,
}

/// Empreinte d'un fichier : son contenu, ou sa date et sa taille s'il est trop gros.
fn fingerprint(path: &Path) -> String {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_file() && m.len() > crate::turn_photo::MAX_CONTENT_BYTES => format!("{:?}", crate::sessions::file_stamp(path)),
        Ok(m) if m.is_file() => std::fs::read(path).map_or_else(|_| "?".into(), |bytes| Sha256::digest(&bytes).iter().map(|b| format!("{b:02x}")).collect()),
        // Dépôt imbriqué, lien symbolique.
        Ok(_) => "-".into(),
        Err(_) => String::new(),
    }
}

pub fn git_state(repo: &Path) -> Result<GitState, String> {
    let files = git::dirty_paths(repo)?.into_iter().map(|p| (p.clone(), fingerprint(&repo.join(&p)))).collect();
    Ok(GitState { repo: repo.to_path_buf(), head: git::head_commit(repo), files })
}

/// Fichiers dont l'état git a changé depuis `before` (modifiés, créés, supprimés, commités ou
/// remis comme avant), relatifs à la racine du dépôt.
pub fn git_changes(before: &GitState) -> Result<Vec<String>, String> {
    let after = git_state(&before.repo)?;
    let mut paths: BTreeSet<String> =
        before.files.keys().chain(after.files.keys()).filter(|p| before.files.get(*p) != after.files.get(*p)).cloned().collect();
    if before.head != after.head {
        paths.extend(git::paths_since(&before.repo, before.head.as_deref(), after.head.as_deref())?);
    }
    Ok(paths.into_iter().collect())
}

pub mod commands {
    use super::GitState;
    use crate::ui_error::ui_err;
    use crate::vcs::worktree::{self, Worktree};
    use serde_json::json;
    use std::path::Path;
    use tauri::{AppHandle, State};

    /// Compte rendu d'une exécution (voir [`super::last_message`]).
    #[tauri::command(async)]
    pub fn scheduled_report(state: State<crate::AppState>, session_id: String, cwd: String) -> Option<String> {
        super::last_message(&crate::conversation::locate(state.scanner.root(), &session_id, Some(&cwd))?)
    }

    /// État git du projet avant une exécution ; null : pas en git. Erreur si le dossier n'existe pas.
    #[tauri::command(async)]
    pub fn scheduled_git_state(app: AppHandle, path: String) -> Result<Option<GitState>, String> {
        if !std::path::Path::new(&path).is_dir() {
            return Err(crate::pty::folder_missing(&path));
        }
        let repo = crate::vcs::commands::repo(&app, &path);
        if repo.kind != crate::vcs::Kind::Git {
            return Ok(None);
        }
        super::git_state(std::path::Path::new(&repo.root)).map(Some)
    }

    /// Fichiers changés depuis `before` (voir [`super::git_changes`]).
    #[tauri::command(async)]
    pub fn scheduled_git_changes(before: GitState) -> Result<Vec<String>, String> {
        super::git_changes(&before)
    }

    /// Nouveau worktree du projet `path`, depuis son `HEAD` local (voir [`worktree::create`]).
    #[tauri::command(async)]
    pub fn scheduled_worktree_create(app: AppHandle, path: String, name: String) -> Result<Worktree, String> {
        let dir = crate::pty::normalize_dir(&path);
        if !Path::new(&dir).is_dir() {
            return Err(crate::pty::folder_missing(&path));
        }
        let repo = crate::vcs::commands::repo(&app, &path);
        if repo.kind != crate::vcs::Kind::Git {
            return Err(ui_err("scheduledTasks.notGit", json!({ "path": path })));
        }
        worktree::create(&repo.root, Path::new(&dir), &name)
    }

    /// Voir [`worktree::commit`].
    #[tauri::command(async)]
    pub fn scheduled_worktree_commit(worktree: Worktree, message: String) -> Result<Option<String>, String> {
        worktree::commit(&worktree, &message)
    }

    /// Voir [`worktree::has_work`].
    #[tauri::command(async)]
    pub fn scheduled_worktree_has_work(worktree: Worktree) -> Result<bool, String> {
        worktree::has_work(&worktree)
    }

    /// Voir [`worktree::remove`].
    #[tauri::command(async)]
    pub fn scheduled_worktree_remove(worktree: Worktree, discard: bool) -> Result<(), String> {
        worktree::remove(&worktree, discard)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn transcript(lines: &[Value]) -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("s.jsonl");
        std::fs::write(&path, lines.iter().map(|l| format!("{l}\n")).collect::<String>()).unwrap();
        (tmp, path)
    }
    fn said(id: &str, block: Value) -> Value {
        json!({ "type": "assistant", "message": { "id": id, "content": [block] } })
    }
    fn text(id: &str, text: &str) -> Value {
        said(id, json!({ "type": "text", "text": text }))
    }
    fn tool(id: &str) -> Value {
        said(id, json!({ "type": "tool_use", "id": "t", "name": "Bash", "input": {} }))
    }
    fn user(content: &str) -> Value {
        json!({ "type": "user", "message": { "content": content } })
    }
    fn report(lines: &[Value]) -> Option<String> {
        let (_tmp, path) = transcript(lines);
        last_message(&path)
    }

    #[test]
    fn report_is_the_last_message_as_is() {
        let long = format!("  Résumé\n\n{}\n", "détail ".repeat(5_000));
        assert_eq!(report(&[user("Consigne"), text("a", "Je regarde."), tool("a"), user("résultat"), text("b", &long)]), Some(long));
        // Plusieurs blocs du même message, raisonnement et sous-agent ignorés.
        let side = json!({ "type": "assistant", "isSidechain": true, "message": { "id": "x", "content": [{ "type": "text", "text": "sous-agent" }] } });
        let thinking = said("b", json!({ "type": "thinking", "thinking": "hum" }));
        assert_eq!(report(&[thinking, text("b", "Un"), text("b", "Deux"), side]).as_deref(), Some("Un\n\nDeux"));
    }

    #[test]
    fn report_after_a_background_task_is_the_new_message() {
        let wait = text("a", "J'attends la fin de la commande.");
        let note = user("<task-notification>fini</task-notification>");
        assert_eq!(report(&[wait.clone(), note.clone(), text("b", "Compte rendu")]).as_deref(), Some("Compte rendu"));
        // Pas encore écrit : rien, plutôt que le message d'avant.
        assert_eq!(report(&[wait, note]), None);
    }

    #[test]
    fn no_report() {
        assert_eq!(report(&[]), None);
        assert_eq!(report(&[user("Consigne"), text("a", "Je regarde."), tool("a")]), None);
        assert_eq!(report(&[text("a", "  ")]), None);
        let error = json!({ "type": "assistant", "isApiErrorMessage": true, "message": { "id": "e", "content": [{ "type": "text", "text": "API Error" }] } });
        assert_eq!(report(&[text("a", "Avant"), error]), None);
        assert_eq!(last_message(Path::new("absent.jsonl")), None);
    }

    #[test]
    fn git_changes_since_the_start() {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        let run = |args: &[&str]| assert!(crate::vcs::run("git", args, d, None).unwrap().ok, "git {args:?}");
        run(&["init", "-q", "-b", "main"]);
        for (k, v) in [("user.email", "t@t"), ("user.name", "t"), ("core.autocrlf", "false")] {
            run(&["config", k, v]);
        }
        let write = |name: &str, text: &str| std::fs::write(d.join(name), text).unwrap();
        for f in ["suivi", "deja", "intact", "commite"] {
            write(f, "1");
        }
        write(".gitignore", "ignore");
        run(&["add", "-A"]);
        run(&["commit", "-qm", "un"]);
        // Travail en cours de l'utilisateur avant l'exécution.
        write("deja", "2");
        write("intact", "2");
        let before = git_state(d).unwrap();
        assert_eq!(git_changes(&before), Ok(vec![]));
        // L'interface garde l'état en JSON.
        let before: GitState = serde_json::from_value(serde_json::to_value(&before).unwrap()).unwrap();

        write("deja", "3");
        write("nouveau", "1");
        write("ignore", "1");
        std::fs::remove_file(d.join("suivi")).unwrap();
        write("commite", "2");
        run(&["commit", "-qm", "deux", "commite"]);
        assert_eq!(git_changes(&before).unwrap(), ["commite", "deja", "nouveau", "suivi"]);
    }

    #[test]
    fn save_and_load_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(load(tmp.path()), Ok(Value::Null));
        let v = json!({ "tasks": [{ "id": "t1", "name": "Résumé" }], "runs": [] });
        save(tmp.path(), &v).unwrap();
        assert_eq!(load(tmp.path()), Ok(v));
    }

    #[test]
    fn invalid_file_is_set_aside() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(file(tmp.path()), "pas du json").unwrap();
        assert_eq!(load(tmp.path()), Ok(Value::Null));
        save(tmp.path(), &json!({ "tasks": [] })).unwrap();
        let copy = std::fs::read_dir(tmp.path())
            .unwrap()
            .flatten()
            .find(|e| e.file_name().to_string_lossy().starts_with("scheduled-tasks.json.bad-"))
            .expect("copie du fichier illisible");
        assert_eq!(std::fs::read_to_string(copy.path()).unwrap(), "pas du json");
    }

    #[test]
    fn unreadable_file_is_an_error() {
        let tmp = tempfile::tempdir().unwrap();
        // Un dossier à la place du fichier : il existe, mais ne se lit pas.
        std::fs::create_dir(file(tmp.path())).unwrap();
        assert!(load(tmp.path()).is_err());
    }
}

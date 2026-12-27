//! Tâches planifiées (voir .scratch/taches-planifiees/spec.md et ADR 0016).
//!
//! L'interface décide de tout (src/modules/scheduledTasks/) ; ici, l'enregistrement des tâches
//! et de leurs exécutions dans `scheduled-tasks.json` du dossier de l'app, à part de
//! `config.json` pour la même raison que `queues.json` (voir chantier_queue.rs). Le contenu est
//! opaque pour le backend (JSON écrit et relu tel quel).

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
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

#[cfg(test)]
mod tests {
    use super::*;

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

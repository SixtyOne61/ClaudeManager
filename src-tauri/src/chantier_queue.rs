//! File de tickets du Chantier (voir .scratch/file-chantier/spec.md et ADR 0009).
//!
//! L'interface décide de tout (src/modules/chantier/queue.ts). Ici, les files de chaque projet
//! sont seulement enregistrées dans `queues.json` du dossier de l'app, à part de `config.json` :
//! elles changent à chaque étape d'un ticket, et un enregistrement de la configuration fait
//! depuis un état un peu ancien ne doit pas les écraser. Le contenu est opaque pour le backend
//! (JSON écrit et relu tel quel). Ordinateur tenu éveillé pendant une file : keep_awake.rs.

use std::path::{Path, PathBuf};

fn file(app_dir: &Path) -> PathBuf {
    app_dir.join("queues.json")
}

/// Files enregistrées, pour l'interface (null : aucune). JSON invalide ou fichier illisible : voir
/// [`crate::config::read_json_or_set_aside`].
pub fn load(app_dir: &Path) -> Result<serde_json::Value, String> {
    crate::config::read_json_or_set_aside(&file(app_dir))
        .map_err(|e| crate::ui_error::ui_err("chantier.queueLoadFailed", serde_json::json!({ "detail": e.to_string() })))
}

/// Files enregistrées, pour les hooks : null aussi si le fichier est invalide ou illisible (ils
/// continuent sans file). Ne fait jamais de copie : un hook passe à chaque tour.
pub fn peek(app_dir: &Path) -> serde_json::Value {
    crate::fsutil::read_json(&file(app_dir)).unwrap_or(serde_json::Value::Null)
}

pub fn save(app_dir: &Path, value: &serde_json::Value) -> Result<(), String> {
    let failed = |detail: String| crate::ui_error::ui_err("chantier.queueSaveFailed", serde_json::json!({ "detail": detail }));
    let text = serde_json::to_string_pretty(value).map_err(|e| failed(e.to_string()))?;
    crate::fsutil::write_atomic(&file(app_dir), text.as_bytes()).map_err(|e| failed(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_and_load_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(load(tmp.path()), Ok(serde_json::Value::Null));
        assert_eq!(peek(tmp.path()), serde_json::Value::Null);
        let v = serde_json::json!({ "projet": { "items": [], "status": { "kind": "ready" } } });
        save(tmp.path(), &v).unwrap();
        assert_eq!(peek(tmp.path()), v);
        assert_eq!(load(tmp.path()), Ok(v));
    }

    #[test]
    fn invalid_file_is_set_aside_by_load_only() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::write(file(tmp.path()), "pas du json").unwrap();
        let copies = || -> Vec<PathBuf> {
            let files = std::fs::read_dir(tmp.path()).unwrap().flatten().map(|e| e.path());
            files.filter(|p| p.to_string_lossy().contains("queues.json.bad-")).collect()
        };
        assert_eq!(peek(tmp.path()), serde_json::Value::Null);
        assert!(copies().is_empty());
        assert_eq!(load(tmp.path()), Ok(serde_json::Value::Null));
        save(tmp.path(), &serde_json::json!({})).unwrap();
        let copies = copies();
        assert_eq!(copies.len(), 1);
        assert_eq!(std::fs::read_to_string(&copies[0]).unwrap(), "pas du json");
    }

    #[test]
    fn unreadable_file_is_an_error_for_load_only() {
        let tmp = tempfile::tempdir().unwrap();
        // Un dossier à la place du fichier : il existe, mais ne se lit pas.
        std::fs::create_dir(file(tmp.path())).unwrap();
        assert!(load(tmp.path()).unwrap_err().contains("chantier.queueLoadFailed"));
        assert_eq!(peek(tmp.path()), serde_json::Value::Null);
    }
}

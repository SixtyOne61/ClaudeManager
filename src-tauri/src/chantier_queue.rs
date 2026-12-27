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

/// Files enregistrées (null : aucune, ou fichier illisible).
pub fn load(app_dir: &Path) -> serde_json::Value {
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
        assert_eq!(load(tmp.path()), serde_json::Value::Null);
        let v = serde_json::json!({ "projet": { "items": [], "status": { "kind": "ready" } } });
        save(tmp.path(), &v).unwrap();
        assert_eq!(load(tmp.path()), v);
        std::fs::write(file(tmp.path()), "pas du json").unwrap();
        assert_eq!(load(tmp.path()), serde_json::Value::Null);
    }
}

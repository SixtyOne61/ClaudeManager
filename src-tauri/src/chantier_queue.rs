//! File de tickets du Chantier (voir .scratch/file-chantier/spec.md et ADR 0009).
//!
//! L'interface décide de tout (src/modules/chantier/queue.ts) ; ici, deux services seulement :
//!
//! - les files de chaque projet sont enregistrées dans `queues.json` du dossier de l'app, à
//!   part de `config.json` : elles changent à chaque étape d'un ticket, et un enregistrement
//!   de la configuration fait depuis un état un peu ancien ne doit pas les écraser. Le contenu
//!   est opaque pour le backend (JSON écrit et relu tel quel) ;
//! - l'ordinateur reste éveillé tant qu'une file tourne ([`KeepAwake`]) : Windows
//!   `SetThreadExecutionState` tenu par un fil dédié, macOS `caffeinate -i`. L'écran peut
//!   s'éteindre.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

fn file(app_dir: &Path) -> PathBuf {
    app_dir.join("queues.json")
}

/// Files enregistrées (null : aucune, ou fichier illisible).
pub fn load(app_dir: &Path) -> serde_json::Value {
    std::fs::read_to_string(file(app_dir))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(serde_json::Value::Null)
}

/// Enregistre les files (écriture dans un fichier temporaire puis renommage).
pub fn save(app_dir: &Path, value: &serde_json::Value) -> Result<(), String> {
    let path = file(app_dir);
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

/// Ordinateur tenu éveillé (état géré par Tauri).
#[derive(Default)]
pub struct KeepAwake(Mutex<Option<Hold>>);

impl KeepAwake {
    /// Tient l'ordinateur éveillé (`on`) ou le relâche. Sans effet si rien ne change.
    pub fn set(&self, on: bool) {
        let mut hold = self.0.lock().unwrap();
        match (on, hold.is_some()) {
            (true, false) => *hold = Hold::start(),
            (false, true) => {
                if let Some(h) = hold.take() {
                    h.stop();
                }
            }
            _ => {}
        }
    }
}

#[cfg(windows)]
pub struct Hold(std::sync::mpsc::Sender<()>);

#[cfg(windows)]
impl Hold {
    /// `ES_CONTINUOUS` vaut pour le fil qui l'a posé : un fil dédié le tient jusqu'à l'arrêt.
    fn start() -> Option<Self> {
        use windows_sys::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        std::thread::Builder::new()
            .name("keep-awake".into())
            .spawn(move || {
                unsafe { SetThreadExecutionState(ES_CONTINUOUS | ES_SYSTEM_REQUIRED) };
                let _ = rx.recv();
                unsafe { SetThreadExecutionState(ES_CONTINUOUS) };
            })
            .ok()?;
        Some(Hold(tx))
    }
    fn stop(self) {
        let _ = self.0.send(());
    }
}

#[cfg(target_os = "macos")]
pub struct Hold(std::process::Child);

#[cfg(target_os = "macos")]
impl Hold {
    /// `caffeinate -i -w <pid>` : s'arrête aussi de lui-même si l'app se ferme.
    fn start() -> Option<Self> {
        std::process::Command::new("caffeinate")
            .args(["-i", "-w", &std::process::id().to_string()])
            .spawn()
            .ok()
            .map(Hold)
    }
    fn stop(mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub struct Hold;

#[cfg(not(any(windows, target_os = "macos")))]
impl Hold {
    fn start() -> Option<Self> {
        None
    }
    fn stop(self) {}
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

//! Case « Lu » des Changements (.scratch/changements/spec.md, « Relecture guidée ») et de la fenêtre
//! de review (.scratch/lisibilite-review/spec.md, « Ordre, repli et "Lu" ») : pour chaque fichier lu, l'empreinte du diff que l'utilisateur avait sous les yeux. Une autre empreinte
//! ensuite : le fichier a changé depuis sa lecture.
//!
//! Les deux fenêtres ne comparent pas au même point de départ : chacune a ses marques.
//! - Changements ([`of_changes`]) : à côté des photos de tour de la conversation
//!   (`turns\<conversation>\read.json`, voir turn_photo.rs), avec lesquelles elles sont supprimées ;
//!   en Perforce aussi, où il n'y a pas de photos. Par chemin complet.
//! - Review ([`of_review`]) : dans son dossier de travail (`reviews\<auteur>\read.json`), vidé au
//!   lancement et à la fin d'une review. Par chemin affiché, relatif au dépôt.

use crate::fsutil::{path_key, write_atomic};
use crate::vcs::FileDiff;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Empreinte lue de chaque fichier, par chemin ([`path_key`]).
#[derive(Default)]
pub struct Marks(BTreeMap<String, String>);

/// Une lecture suivie d'une écriture à la fois.
static LOCK: Mutex<()> = Mutex::new(());

/// Fichier des marques des Changements (`None` : identifiant invalide).
pub fn of_changes(app_dir: &Path, session_id: &str) -> Option<PathBuf> {
    Some(crate::turn_photo::dir(app_dir, session_id)?.join("read.json"))
}

/// Fichier des marques de la review de `author_id` (`None` : identifiant invalide).
pub fn of_review(app_dir: &Path, author_id: &str) -> Option<PathBuf> {
    Some(crate::review::state::work_dir(app_dir, author_id).ok()?.join("read.json"))
}

impl Marks {
    /// Un fichier absent ou illisible : rien n'est lu.
    pub fn load(file: Option<&Path>) -> Self {
        let data = file.and_then(|p| std::fs::read(p).ok()).unwrap_or_default();
        Self(serde_json::from_slice(&data).unwrap_or_default())
    }

    pub fn of(&self, path: &Path) -> Option<String> {
        self.0.get(&path_key(&path.to_string_lossy())).cloned()
    }
}

/// Coche `path` dans `file` avec l'empreinte affichée, ou le décoche (`None`).
pub fn set(file: Option<PathBuf>, path: &str, fingerprint: Option<String>) -> Result<(), String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let file = file.ok_or("identifiant invalide")?;
    let mut marks = Marks::load(Some(&file)).0;
    match fingerprint {
        Some(f) => marks.insert(path_key(path), f),
        None => marks.remove(&path_key(path)),
    };
    file.parent().map_or(Ok(()), std::fs::create_dir_all).map_err(|e| e.to_string())?;
    let data = serde_json::to_vec_pretty(&marks).map_err(|e| e.to_string())?;
    write_atomic(&file, &data).map_err(|e| e.to_string())
}

/// Empreinte du diff normal d'un fichier, quel que soit l'affichage choisi. Sans son en-tête : le
/// chemin affiché change quand la conversation passe dans un worktree. Pour un binaire, la date et
/// la taille du fichier `disk`.
pub fn fingerprint(f: &FileDiff, disk: &Path) -> String {
    let content = match &f.diff {
        Some(diff) => diff.lines().skip_while(|l| !l.starts_with("@@")).collect::<Vec<_>>().join("\n"),
        None => format!("{:?}", crate::sessions::file_stamp(disk)),
    };
    Sha256::digest(format!("{:?}\n{content}", f.status)).iter().map(|b| format!("{b:02x}")).collect()
}

pub mod commands {
    use crate::ui_error::ui_err;
    use serde_json::json;
    use tauri::{AppHandle, Manager};

    /// Voir [`super::set`]. `file` : chemin complet.
    #[tauri::command(async)]
    pub fn changes_set_read(app: AppHandle, session_id: String, file: String, fingerprint: Option<String>) -> Result<(), String> {
        super::set(super::of_changes(&app.state::<crate::AppState>().paths.app_dir, &session_id), &file, fingerprint)
    }

    /// Voir [`super::set`]. `file` : chemin affiché. Refusé une fois la review close : ses marques
    /// sont supprimées.
    #[tauri::command(async)]
    pub fn review_set_read(app: AppHandle, author_id: String, file: String, fingerprint: Option<String>) -> Result<(), String> {
        let app_dir = &app.state::<crate::AppState>().paths.app_dir;
        if !crate::review::state::load(app_dir, &author_id).is_some_and(|r| r.is_active()) {
            return Err(ui_err("review.notFound", json!({})));
        }
        super::set(super::of_review(app_dir, &author_id), &file, fingerprint)
    }
}

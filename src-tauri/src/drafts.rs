//! Brouillons : texte et pièces jointes de la zone de saisie pas encore envoyés, un fichier
//! `drafts\<session-id>.json` par conversation (écrit par `src/drafts.ts`).
//!
//! Supprimé avec la conversation ; une conversation archivée garde le sien. Les images collées
//! citées par un brouillon ne sont pas vidées (voir [`crate::attachments::clear`]).

use crate::fsutil::{path_key, write_atomic};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Default, Debug, PartialEq)]
pub struct Draft {
    #[serde(default)]
    pub text: String,
    /// Chemins des pièces jointes.
    #[serde(default)]
    pub paths: Vec<String>,
}

/// Brouillon relu : `paths` ne contient que les pièces jointes encore sur le disque.
#[derive(Serialize, Debug, PartialEq)]
pub struct SavedDraft {
    pub text: String,
    pub paths: Vec<String>,
    /// Pièces jointes disparues depuis.
    pub missing: Vec<String>,
}

pub fn dir(app_dir: &Path) -> PathBuf {
    app_dir.join("drafts")
}

fn file(app_dir: &Path, session_id: &str) -> PathBuf {
    dir(app_dir).join(format!("{session_id}.json"))
}

fn load(path: &Path) -> Option<Draft> {
    serde_json::from_slice(&std::fs::read(path).ok()?).ok()
}

/// Brouillon de la conversation (`None` : absent ou illisible).
pub fn read(app_dir: &Path, session_id: &str) -> Option<SavedDraft> {
    let draft = load(&file(app_dir, session_id))?;
    let (paths, missing) = draft.paths.into_iter().partition(|p| Path::new(p).exists());
    Some(SavedDraft { text: draft.text, paths, missing })
}

/// Enregistre le brouillon ; vide, il est supprimé.
pub fn write(app_dir: &Path, session_id: &str, draft: &Draft) -> std::io::Result<()> {
    if draft.text.trim().is_empty() && draft.paths.is_empty() {
        return match std::fs::remove_file(file(app_dir, session_id)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        };
    }
    write_atomic(&file(app_dir, session_id), &serde_json::to_vec(draft)?)
}

/// Conversation supprimée : son brouillon aussi.
pub fn remove(app_dir: &Path, session_id: &str) {
    let _ = std::fs::remove_file(file(app_dir, session_id));
}

/// Pièces jointes citées par les brouillons, au format de [`path_key`].
pub fn attached(app_dir: &Path) -> HashSet<String> {
    let Ok(entries) = std::fs::read_dir(dir(app_dir)) else { return HashSet::new() };
    entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter_map(|p| load(&p))
        .flat_map(|d| d.paths)
        .map(|p| path_key(&p))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_read_and_remove() {
        let tmp = tempfile::tempdir().unwrap();
        let app = tmp.path();
        let here = app.join("a.png");
        std::fs::write(&here, "x").unwrap();
        let here = here.to_string_lossy().into_owned();
        let gone = app.join("b.png").to_string_lossy().into_owned();
        assert_eq!(read(app, "s"), None);

        let draft = Draft { text: "bonjour\n".into(), paths: vec![here.clone(), gone.clone()] };
        write(app, "s", &draft).unwrap();
        assert_eq!(read(app, "s"), Some(SavedDraft { text: "bonjour\n".into(), paths: vec![here.clone()], missing: vec![gone.clone()] }));
        assert_eq!(attached(app), HashSet::from([path_key(&here), path_key(&gone)]));

        // Vidé : plus de fichier, et vider deux fois n'est pas une erreur.
        write(app, "s", &Draft::default()).unwrap();
        write(app, "s", &Draft::default()).unwrap();
        assert!(!file(app, "s").exists());

        write(app, "s", &draft).unwrap();
        remove(app, "s");
        assert_eq!(read(app, "s"), None);
        assert!(attached(app).is_empty());
    }
}

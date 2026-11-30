//! État d'une review, enregistré par conversation de l'**auteur** dans
//! `%APPDATA%\claude-manager\reviews\<auteur>.json` (écriture atomique). Les diffs envoyés au
//! reviewer sont à côté, dans `reviews\<auteur>\diff-<n>.diff`.
//!
//! Une review est une liste de **fils de commentaire** ([`Thread`]) ancrés sur un fichier (et des
//! lignes), ouverts par le reviewer (`r1`, `r2`…) ou par l'utilisateur (`c1`…). Chaque message
//! porte son émetteur ([`Speaker`]).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Où en est la review.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// Boucle automatique reviewer ↔ auteur.
    #[default]
    Loop,
    /// Relecture par l'utilisateur dans la fenêtre de diff.
    Diff,
    /// Approuvée (poussée ou soumise) : close.
    Approved,
    /// Abandonnée : close.
    Cancelled,
}

/// Pourquoi la boucle automatique s'est arrêtée.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StopReason {
    /// Le reviewer a approuvé.
    Approved,
    /// Nombre maximum d'itérations atteint.
    MaxIterations,
    /// « Interrompre ».
    Interrupted,
    /// Réponse du reviewer illisible deux fois de suite.
    InvalidVerdict,
    /// Claude Code n'a pas démarré dans la conversation reviewer : rien n'a été relu.
    ReviewerStart,
    /// Tour de l'auteur en erreur, ou son terminal fermé.
    AuthorTurn,
    /// Tour du reviewer en erreur, son terminal fermé, ou boucle d'une session précédente.
    Failed,
}

/// Émetteur d'un message de fil.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Speaker {
    Reviewer,
    Author,
    User,
}

/// État d'un fil.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub enum ThreadStatus {
    #[default]
    Open,
    /// Résolu par l'utilisateur.
    Resolved,
    /// Le code commenté n'existe plus (voir le ré-ancrage, ticket 06).
    Obsolete,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadMessage {
    pub speaker: Speaker,
    pub text: String,
    /// ms depuis 1970.
    pub at: u64,
}

/// Un fil de commentaire.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Thread {
    /// `rN` (ouvert par le reviewer) ou `cN` (par l'utilisateur).
    pub id: String,
    /// Chemin relatif à la racine du dépôt (séparateurs `/`).
    pub file: String,
    /// Plage de lignes (côté nouveau fichier), ou `None` : le fichier entier.
    pub lines: Option<(u32, u32)>,
    /// Gravité donnée par le reviewer : `bloquant`, `suggestion` ou `détail`.
    pub severity: Option<String>,
    pub status: ThreadStatus,
    /// L'auteur ou le reviewer propose de le résoudre (seul l'utilisateur résout).
    pub resolution_proposed: bool,
    pub messages: Vec<ThreadMessage>,
    /// Texte des lignes commentées à la création, pour suivre le fil quand le code bouge
    /// (voir threads.rs, `reanchor`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub anchor: Vec<String>,
    /// À transmettre à l'auteur (nouveau message du reviewer ou de l'utilisateur).
    pub pending_for_author: bool,
    /// À transmettre au reviewer (nouvelle réponse de l'auteur).
    pub pending_for_reviewer: bool,
}

impl Thread {
    /// Fil encore à traiter : ni résolu, ni obsolète, ni proposé à la résolution.
    pub fn is_open(&self) -> bool {
        self.status == ThreadStatus::Open && !self.resolution_proposed
    }

    /// `src/a.rs:12-18`, `src/a.rs:12` ou `src/a.rs`.
    pub fn location(&self) -> String {
        match self.lines {
            Some((a, b)) if a == b => format!("{}:{a}", self.file),
            Some((a, b)) => format!("{}:{a}-{b}", self.file),
            None => self.file.clone(),
        }
    }
}

/// Une review.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Review {
    pub author_id: String,
    pub reviewer_id: String,
    /// Dossier de l'auteur.
    pub cwd: String,
    pub project_key: String,
    /// Changelist p4 relue (`None` en git).
    pub change: Option<String>,
    pub phase: Phase,
    pub stop_reason: Option<StopReason>,
    /// Itérations reviewer → auteur → reviewer déjà faites.
    pub iteration: u32,
    pub max_iterations: u32,
    pub threads: Vec<Thread>,
    /// Prochains numéros de fil.
    pub next_remark: u32,
    pub next_comment: u32,
    /// Message de commit ou description de la changelist (proposé par l'auteur, modifiable).
    pub commit_message: Option<String>,
    pub started_at: u64,
    pub updated_at: u64,
}

impl Review {
    pub fn open_count(&self) -> usize {
        self.threads.iter().filter(|t| t.is_open()).count()
    }

    pub fn thread_mut(&mut self, id: &str) -> Option<&mut Thread> {
        self.threads.iter_mut().find(|t| t.id.eq_ignore_ascii_case(id))
    }

    /// La review est-elle encore en cours (boucle ou relecture) ?
    pub fn is_active(&self) -> bool {
        matches!(self.phase, Phase::Loop | Phase::Diff)
    }
}

pub fn reviews_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("reviews")
}

fn file(app_dir: &Path, author_id: &str) -> Result<PathBuf, String> {
    crate::actions::validate_session_id(author_id)?;
    Ok(reviews_dir(app_dir).join(format!("{author_id}.json")))
}

/// Dossier des diffs d'une review.
pub fn work_dir(app_dir: &Path, author_id: &str) -> Result<PathBuf, String> {
    crate::actions::validate_session_id(author_id)?;
    Ok(reviews_dir(app_dir).join(author_id))
}

pub fn load(app_dir: &Path, author_id: &str) -> Option<Review> {
    let text = std::fs::read_to_string(file(app_dir, author_id).ok()?).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn save(app_dir: &Path, r: &Review) -> Result<(), String> {
    let path = file(app_dir, &r.author_id)?;
    std::fs::create_dir_all(reviews_dir(app_dir)).map_err(|e| e.to_string())?;
    let data = serde_json::to_vec_pretty(r).map_err(|e| e.to_string())?;
    crate::activity::write_atomic(&path, &data).map_err(|e| e.to_string())
}

/// Toutes les reviews enregistrées.
pub fn list(app_dir: &Path) -> Vec<Review> {
    let Ok(entries) = std::fs::read_dir(reviews_dir(app_dir)) else { return Vec::new() };
    entries
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| load(app_dir, &e.path().file_stem()?.to_string_lossy()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "123e4567-e89b-12d3-a456-426614174000";

    #[test]
    fn save_load_list() {
        let tmp = tempfile::tempdir().unwrap();
        let r = Review { author_id: A.into(), reviewer_id: "x".into(), max_iterations: 3, ..Default::default() };
        save(tmp.path(), &r).unwrap();
        assert_eq!(load(tmp.path(), A), Some(r.clone()));
        assert_eq!(list(tmp.path()), vec![r]);
        assert!(save(tmp.path(), &Review { author_id: "../x".into(), ..Default::default() }).is_err());
    }

    #[test]
    fn thread_helpers() {
        let mut t = Thread { id: "r1".into(), file: "a.rs".into(), lines: Some((3, 3)), ..Default::default() };
        assert_eq!(t.location(), "a.rs:3");
        t.lines = Some((3, 8));
        assert_eq!(t.location(), "a.rs:3-8");
        assert!(t.is_open());
        t.resolution_proposed = true;
        assert!(!t.is_open());
    }
}

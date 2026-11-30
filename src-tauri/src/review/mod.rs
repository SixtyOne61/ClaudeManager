//! Module Review : relecture du travail d'une conversation (l'**auteur**) par une conversation
//! **reviewer** en lecture seule, puis par l'utilisateur, avant de pousser. Voir
//! `.scratch/review/spec.md`, ADR 0004 et 0005.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Pitch de base du reviewer, quand l'utilisateur n'en a pas choisi d'autre.
pub const DEFAULT_PITCH: &str = "Tu es le reviewer d'un changement de code écrit par un autre agent (l'auteur). Relis-le comme un développeur senior exigeant mais pragmatique :
- correction : bugs, cas limites, erreurs non gérées, concurrence, fuites ;
- conception : le code est-il à la bonne place, simple, cohérent avec le reste du dépôt ;
- lisibilité : noms, commentaires utiles, code mort ;
- sécurité et performances quand c'est pertinent ;
- tests : ce qui change est-il vérifié.
Lis le code autour du diff pour juger en contexte. Ne signale que ce qui mérite d'être changé, sans pinaillage de style déjà couvert par les outils. Sois précis : fichier, lignes, problème, correction proposée.";

/// Itérations reviewer ↔ auteur par défaut, et bornes.
pub const DEFAULT_MAX_ITERATIONS: u32 = 3;

/// Réglages du module Review (`Config::modules.review`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewSettings {
    /// Module activé : `/review` est intercepté et l'onglet Review apparaît dans les réglages.
    pub enabled: bool,
    /// Pitch de base (`None` : [`DEFAULT_PITCH`]).
    pub base_pitch: Option<String>,
    /// Nombre maximum d'itérations de la boucle automatique.
    pub max_iterations: u32,
    /// Modèle du reviewer (`--model`) ; `None` : celui de Claude Code par défaut.
    pub model: Option<String>,
    /// Réglages par clé de projet.
    pub projects: HashMap<String, ReviewProjectSettings>,
}

impl Default for ReviewSettings {
    fn default() -> Self {
        Self { enabled: false, base_pitch: None, max_iterations: DEFAULT_MAX_ITERATIONS, model: None, projects: HashMap::new() }
    }
}

/// Réglages du module Review propres à un projet.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewProjectSettings {
    /// Ajouté au pitch de base pour ce projet.
    pub pitch_addition: Option<String>,
    /// Modèle du reviewer pour ce projet (prioritaire sur le réglage général).
    pub model: Option<String>,
}

#[allow(dead_code)] // utilisés par la boucle de review (ticket 04)
impl ReviewSettings {
    /// Pitch complet pour un projet : pitch de base, puis l'ajout du projet.
    pub fn pitch_for(&self, project_key: &str) -> String {
        let base = self.base_pitch.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(DEFAULT_PITCH);
        match self.projects.get(project_key).and_then(|p| p.pitch_addition.as_deref()).map(str::trim).filter(|s| !s.is_empty()) {
            Some(extra) => format!("{base}\n\nPropre à ce projet :\n{extra}"),
            None => base.to_string(),
        }
    }

    /// Modèle du reviewer pour un projet (`None` : modèle par défaut de Claude Code).
    pub fn model_for(&self, project_key: &str) -> Option<String> {
        let clean = |m: Option<&String>| m.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        clean(self.projects.get(project_key).and_then(|p| p.model.as_ref())).or_else(|| clean(self.model.as_ref()))
    }
}

/// Modules de l'app, chacun avec ses réglages (`Config::modules`).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Modules {
    pub review: ReviewSettings,
}

pub mod commands {
    /// Pitch de base par défaut (bouton « Rétablir le défaut »).
    #[tauri::command]
    pub fn review_default_pitch() -> &'static str {
        super::DEFAULT_PITCH
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_and_old_config() {
        let s: ReviewSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(s, ReviewSettings::default());
        assert!(!s.enabled);
        assert_eq!(s.max_iterations, 3);
        let m: Modules = serde_json::from_str("{}").unwrap();
        assert_eq!(m.review, ReviewSettings::default());
    }

    #[test]
    fn pitch_and_model_per_project() {
        let mut s = ReviewSettings::default();
        assert_eq!(s.pitch_for("p"), DEFAULT_PITCH);
        s.base_pitch = Some("  ".into());
        assert_eq!(s.pitch_for("p"), DEFAULT_PITCH);
        s.base_pitch = Some("Base".into());
        s.model = Some("sonnet".into());
        s.projects.insert("p".into(), ReviewProjectSettings { pitch_addition: Some("Unreal : pas de new.".into()), model: Some(" opus ".into()) });
        assert_eq!(s.pitch_for("p"), "Base\n\nPropre à ce projet :\nUnreal : pas de new.");
        assert_eq!(s.pitch_for("q"), "Base");
        assert_eq!(s.model_for("p").as_deref(), Some("opus"));
        assert_eq!(s.model_for("q").as_deref(), Some("sonnet"));
    }
}

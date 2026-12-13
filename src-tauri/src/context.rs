//! Remplissage du contexte de chaque conversation, relevé par la ligne d'état.
//!
//! # Fonctionnement
//!
//! - La sous-commande `statusline` (voir limits.rs) reçoit de Claude Code, après chaque
//!   réponse, le `session_id` de la conversation et `context_window.used_percentage` (de 0
//!   à 100, absent ou `null` avant le premier appel à l'API), avec la taille de la fenêtre
//!   (`context_window.context_window_size`). [`record`] les écrit dans
//!   `%APPDATA%\claude-manager\context\<session_id>.json` ([`ContextInfo`]), seulement si
//!   la valeur a changé. Un fichier par conversation : deux conversations qui répondent en
//!   même temps ne se gênent pas.
//!   Avec eux, les jetons d'entrée de la dernière réponse (`context_window.total_input_tokens`).
//! - Depuis Claude Code 2.1.33x, `used_percentage` est compté sur la fenêtre d'auto-compact
//!   (comme `/context`), plus petite que `context_window_size` (constaté : 400 k sur 1 M pour
//!   Opus 5.5). Le pied de la conversation reprend ce pourcentage, pour dire la même chose que
//!   le bandeau de hand off ; les jetons relevés lui servent à vérifier qu'il porte sur la même
//!   réponse, et à en déduire la fenêtre d'auto-compact sinon.
//! - Le fichier reste quand le terminal intégré est fermé : c'est la dernière valeur connue.
//! - [`ContextInfo::since`] marque le début du remplissage en cours : il est remis à l'heure
//!   de la mise à jour quand le contexte baisse nettement (`/compact`). Une suggestion
//!   ignorée avant cette baisse peut ainsi reparaître (voir suggestions.rs).
//! - L'app garde toutes les valeurs en mémoire ([`ContextStore`]), surveille le dossier
//!   ([`start_watcher`]) et prévient à chaque changement : les suggestions sont alors
//!   recalculées et émises vers l'interface (voir lib.rs).
//!
//! Pas de réseau, aucun appel à un modèle.

use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::AppHandle;

const CONTEXT_DIR: &str = "context";
/// Baisse (en points) à partir de laquelle le remplissage est considéré comme reparti de
/// zéro (`/compact`).
const DROP_RESTART: f64 = 5.0;

/// Contenu d'un fichier `context\<session_id>.json`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ContextInfo {
    pub session_id: String,
    /// Part du contexte utilisée, de 0 à 100.
    pub used_percentage: f64,
    /// Taille de la fenêtre de contexte en tokens, telle que Claude Code la donne (absente
    /// dans les fichiers écrits par une version plus ancienne de l'app).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window_size: Option<u64>,
    /// Jetons d'entrée de la réponse sur laquelle porte le pourcentage (absents dans les
    /// fichiers écrits par une version plus ancienne de l'app ou de Claude Code).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tokens: Option<u64>,
    /// Dernière mise à jour, en millisecondes depuis 1970.
    pub at: u64,
    /// Début du remplissage en cours (dernière baisse nette du contexte), en millisecondes.
    pub since: u64,
}

/// Relevé lu dans l'entrée de la ligne d'état.
#[derive(Debug, PartialEq)]
pub struct Reading {
    pub session_id: String,
    pub pct: f64,
    pub window: Option<u64>,
    pub tokens: Option<u64>,
}

/// Lit la conversation et le remplissage de son contexte dans l'entrée de la ligne d'état.
/// `None` : identifiant absent ou invalide, ou pourcentage absent (pas encore d'appel à l'API).
pub fn parse_input(input: &Value) -> Option<Reading> {
    let id = input.get("session_id")?.as_str()?;
    crate::actions::validate_session_id(id).ok()?;
    let pct = input.pointer("/context_window/used_percentage")?.as_f64().filter(|p| p.is_finite() && *p >= 0.0)?;
    let window = input.pointer("/context_window/context_window_size").and_then(Value::as_u64).filter(|w| *w > 0);
    let tokens = input.pointer("/context_window/total_input_tokens").and_then(Value::as_u64).filter(|t| *t > 0);
    // Au dixième près : de petites variations d'arrondi ne réécrivent pas le fichier.
    Some(Reading { session_id: id.to_string(), pct: ((pct.min(100.0)) * 10.0).round() / 10.0, window, tokens })
}

/// Nouvelle valeur, à partir de la précédente : `since` est gardé, sauf après une baisse nette.
pub fn merge(prev: Option<&ContextInfo>, r: &Reading, at: u64) -> ContextInfo {
    let since = match prev {
        Some(p) if r.pct > p.used_percentage - DROP_RESTART => p.since,
        _ => at,
    };
    ContextInfo { session_id: r.session_id.clone(), used_percentage: r.pct, context_window_size: r.window, tokens: r.tokens, at, since }
}

pub fn context_dir(app_dir: &Path) -> PathBuf {
    app_dir.join(CONTEXT_DIR)
}

pub fn read(dir: &Path, session_id: &str) -> Option<ContextInfo> {
    crate::actions::validate_session_id(session_id).ok()?;
    let text = std::fs::read_to_string(dir.join(format!("{session_id}.json"))).ok()?;
    serde_json::from_str::<ContextInfo>(&text).ok().filter(|c| c.session_id == session_id)
}

/// Toutes les valeurs connues (fichiers illisibles ignorés).
pub fn read_all(dir: &Path) -> HashMap<String, ContextInfo> {
    let Ok(entries) = std::fs::read_dir(dir) else { return HashMap::new() };
    entries
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension()? != "json" {
                return None;
            }
            read(dir, &p.file_stem()?.to_string_lossy())
        })
        .map(|c| (c.session_id.clone(), c))
        .collect()
}

/// Enregistre le remplissage d'une conversation, d'un coup (fichier temporaire puis
/// renommage). `None` : valeurs inchangées, rien n'est écrit.
pub fn record(dir: &Path, r: &Reading, at: u64) -> std::io::Result<Option<ContextInfo>> {
    let prev = read(dir, &r.session_id);
    if prev.as_ref().is_some_and(|p| p.used_percentage == r.pct && p.context_window_size == r.window && p.tokens == r.tokens) {
        return Ok(None);
    }
    let info = merge(prev.as_ref(), r, at);
    std::fs::create_dir_all(dir)?;
    let data = serde_json::to_vec(&info).map_err(std::io::Error::other)?;
    crate::fsutil::write_atomic(&dir.join(format!("{}.json", r.session_id)), &data)?;
    Ok(Some(info))
}

/// Appelé par la sous-commande `statusline` avec son entrée. Toute erreur est ignorée.
pub fn record_from_statusline(app_dir: &Path, input: &Value) {
    if let Some(r) = parse_input(input) {
        let _ = record(&context_dir(app_dir), &r, crate::fsutil::now_ms());
    }
}

/// Dernier remplissage connu de chaque conversation, gardé en mémoire par l'app.
#[derive(Default)]
pub struct ContextStore(Mutex<HashMap<String, ContextInfo>>);

impl ContextStore {
    pub fn load(app_dir: &Path) -> Self {
        Self(Mutex::new(read_all(&context_dir(app_dir))))
    }

    pub fn all(&self) -> HashMap<String, ContextInfo> {
        self.0.lock().unwrap().clone()
    }

    /// Oublie les conversations qui ne sont plus gardées (`keep` faux), sauf celles relevées
    /// après `before` (ms) : voir [`crate::fsutil::remove_stale_session_files`].
    pub fn retain(&self, keep: impl Fn(&str) -> bool, before: u64) {
        self.0.lock().unwrap().retain(|id, info| keep(id) || info.at > before);
    }

    fn set(&self, info: ContextInfo) {
        self.0.lock().unwrap().insert(info.session_id.clone(), info);
    }
}

/// Observe le dossier `context` : chaque fichier modifié est relu dans `store`, puis
/// `on_change` est appelé (une fois par rafale d'écritures).
pub fn start_watcher(app: AppHandle, app_dir: &Path, on_change: fn(&AppHandle)) {
    use tauri::Manager;
    let dir = context_dir(app_dir);
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        for p in &event.paths {
            if let Some(stem) = p.file_stem().filter(|_| p.extension().is_some_and(|x| x == "json")) {
                let _ = tx.send(stem.to_string_lossy().to_string());
            }
        }
    });
    let Ok(mut watcher) = watcher else { return };
    if watcher.watch(&dir, RecursiveMode::NonRecursive).is_err() {
        return;
    }
    std::thread::spawn(move || {
        let _watcher = watcher;
        while let Ok(first) = rx.recv() {
            // Regroupe les évènements d'une même écriture (et de conversations voisines).
            let mut ids = HashSet::from([first]);
            while let Ok(id) = rx.recv_timeout(Duration::from_millis(100)) {
                ids.insert(id);
            }
            let store = app.state::<ContextStore>();
            let mut changed = false;
            for id in ids {
                if let Some(info) = read(&dir, &id) {
                    store.set(info);
                    changed = true;
                }
            }
            if changed {
                on_change(&app);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ID: &str = "28cde7fb-e61a-4bd9-a66f-10ba27d395a5";
    const ID2: &str = "0f2c1a9e-1111-4222-8333-444455556666";

    fn reading(id: &str, pct: f64, window: Option<u64>) -> Reading {
        Reading { session_id: id.into(), pct, window, tokens: None }
    }

    #[test]
    fn parses_statusline_input() {
        let input = json!({"session_id": ID, "context_window": {"used_percentage": 42.36, "context_window_size": 200000}});
        assert_eq!(parse_input(&input), Some(reading(ID, 42.4, Some(200_000))));
        // Jetons de la dernière réponse (pourcentage compté sur la fenêtre d'auto-compact).
        let input = json!({"session_id": ID, "context_window": {"used_percentage": 19, "context_window_size": 1000000, "total_input_tokens": 76431}});
        assert_eq!(parse_input(&input), Some(Reading { tokens: Some(76_431), ..reading(ID, 19.0, Some(1_000_000)) }));
        assert_eq!(parse_input(&json!({"session_id": ID, "context_window": {"used_percentage": 130}})), Some(reading(ID, 100.0, None)));
        // Taille absurde : ignorée, le pourcentage reste.
        assert_eq!(parse_input(&json!({"session_id": ID, "context_window": {"used_percentage": 5, "context_window_size": 0}})), Some(reading(ID, 5.0, None)));
        // Pas encore d'appel à l'API, valeur invalide, identifiant absent ou dangereux.
        assert_eq!(parse_input(&json!({"session_id": ID, "context_window": {"used_percentage": null}})), None);
        assert_eq!(parse_input(&json!({"session_id": ID})), None);
        assert_eq!(parse_input(&json!({"session_id": ID, "context_window": {"used_percentage": -3}})), None);
        assert_eq!(parse_input(&json!({"context_window": {"used_percentage": 10}})), None);
        assert_eq!(parse_input(&json!({"session_id": "..\\..\\x", "context_window": {"used_percentage": 10}})), None);
    }

    #[test]
    fn since_restarts_after_a_clear_drop() {
        let a = merge(None, &reading(ID, 20.0, None), 100);
        assert_eq!(a.since, 100);
        let b = merge(Some(&a), &reading(ID, 65.0, None), 200);
        assert_eq!((b.used_percentage, b.at, b.since), (65.0, 200, 100));
        // Petite baisse (arrondi, changement de modèle mineur) : même remplissage.
        let c = merge(Some(&b), &reading(ID, 61.0, None), 300);
        assert_eq!(c.since, 100);
        // `/compact` : le contexte retombe, le remplissage repart.
        let d = merge(Some(&c), &reading(ID, 18.0, None), 400);
        assert_eq!(d.since, 400);
    }

    #[test]
    fn records_per_conversation_and_keeps_last_value() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path().join("context");
        let first = record(&d, &reading(ID, 12.0, None), 1).unwrap().unwrap();
        assert_eq!(first, ContextInfo { session_id: ID.into(), used_percentage: 12.0, context_window_size: None, tokens: None, at: 1, since: 1 });
        // Valeur inchangée : rien n'est réécrit.
        assert_eq!(record(&d, &reading(ID, 12.0, None), 2).unwrap(), None);
        assert_eq!(read(&d, ID).unwrap().at, 1);
        // Mise à jour, et une deuxième conversation à part.
        record(&d, &reading(ID, 64.5, Some(400_000)), 3).unwrap();
        record(&d, &reading(ID2, 30.0, None), 4).unwrap();
        let all = read_all(&d);
        assert_eq!(all.len(), 2);
        assert_eq!(all[ID], ContextInfo { session_id: ID.into(), used_percentage: 64.5, context_window_size: Some(400_000), tokens: None, at: 3, since: 1 });
        assert_eq!(all[ID2].used_percentage, 30.0);
        // Format du fichier, sans fichier temporaire restant.
        let v: Value = serde_json::from_str(&std::fs::read_to_string(d.join(format!("{ID}.json"))).unwrap()).unwrap();
        assert_eq!(v, json!({"sessionId": ID, "usedPercentage": 64.5, "contextWindowSize": 400_000, "at": 3, "since": 1}));
        assert_eq!(std::fs::read_dir(&d).unwrap().count(), 2);
        // Fichiers étrangers ou illisibles ignorés.
        std::fs::write(d.join("pas-un-id.json"), "{}").unwrap();
        std::fs::write(d.join(format!("{ID2}.json")), "pas du json").unwrap();
        assert_eq!(read_all(&d).len(), 1);
        assert_eq!(read(&d, "../x"), None);
        // Fenêtre seule changée : réécrit ; ancien fichier sans fenêtre : encore lisible.
        assert!(record(&d, &reading(ID, 64.5, Some(1_000_000)), 5).unwrap().is_some());
        std::fs::write(d.join(format!("{ID2}.json")), format!(r#"{{"sessionId":"{ID2}","usedPercentage":30.0,"at":4,"since":4}}"#)).unwrap();
        assert_eq!(read(&d, ID2).unwrap().context_window_size, None);
        // Jetons seuls changés (même pourcentage arrondi) : réécrit.
        let r = Reading { tokens: Some(640_000), ..reading(ID, 64.5, Some(1_000_000)) };
        assert_eq!(record(&d, &r, 6).unwrap().unwrap().tokens, Some(640_000));
    }

    #[test]
    fn records_from_statusline_input() {
        let dir = tempfile::tempdir().unwrap();
        record_from_statusline(dir.path(), &json!({"session_id": ID, "context_window": {"used_percentage": 81.0}}));
        record_from_statusline(dir.path(), &json!({"session_id": ID2, "context_window": {"used_percentage": null}}));
        let all = read_all(&context_dir(dir.path()));
        assert_eq!(all.len(), 1);
        assert_eq!(all[ID].used_percentage, 81.0);
    }
}

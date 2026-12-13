//! Mise à la Corbeille automatique des archives anciennes.
//!
//! Une conversation archivée depuis plus de `days` jours part dans la Corbeille (récupérable,
//! voir `actions::trash_archive`). Un projet ou un hub archivé depuis plus de `days` jours
//! dont il ne reste plus aucune conversation dans les archives disparaît de l'app : ses
//! préférences sont oubliées (son dossier n'est pas touché). Le backend lance la purge au
//! démarrage, quand le réglage change ([`PurgeWorker::wake`]) puis toutes les heures ; le
//! bilan attend que l'interface le prenne ([`PurgeWorker::take`], évènement [`EVT_PURGED`]).

use crate::config::{ArchiveEntry, Config};
use serde::Serialize;
use std::collections::HashSet;
use std::sync::mpsc::Sender;
use std::sync::Mutex;
use std::time::Duration;

pub const INTERVAL: Duration = Duration::from_secs(60 * 60);
/// Un bilan attend d'être pris par l'interface ([`PurgeWorker::take`]).
pub const EVT_PURGED: &str = "archives-purged";

/// Bornes du nombre de jours (l'interface borne aussi le champ).
pub(crate) const DAYS_MIN: u32 = 1;
pub(crate) const DAYS_MAX: u32 = 3650;

use crate::fsutil::DAY_MS;

pub fn cutoff(now: u64, days: u32) -> u64 {
    now.saturating_sub(u64::from(days.clamp(DAYS_MIN, DAYS_MAX)) * DAY_MS)
}

pub fn expired_conversations(cfg: &Config, cutoff: u64) -> Vec<ArchiveEntry> {
    cfg.archives.iter().filter(|a| a.archived_at < cutoff).cloned().collect()
}

/// Oublie les projets et hubs archivés avant `cutoff` dont aucune conversation n'est encore
/// dans les archives (toutes mises à la Corbeille, ou restaurées seules). Un projet sort
/// aussi de sa catégorie. Renvoie le nombre de projets et de hubs oubliés.
pub fn forget_expired_containers(cfg: &mut Config, cutoff: u64) -> u32 {
    let in_archives: HashSet<&str> = cfg.archives.iter().map(|a| a.session_id.as_str()).collect();
    let gone = |ids: &[String], at: u64| at < cutoff && !ids.iter().any(|id| in_archives.contains(id.as_str()));

    let projects: Vec<String> = cfg
        .projects
        .iter()
        .filter(|(_, p)| p.archived.as_ref().is_some_and(|a| gone(&a.session_ids, a.archived_at)))
        .map(|(k, _)| k.clone())
        .collect();
    let hubs: HashSet<String> = cfg
        .hubs
        .iter()
        .filter(|h| h.archived.as_ref().is_some_and(|a| gone(&a.session_ids, a.archived_at)))
        .map(|h| h.id.clone())
        .collect();

    for key in &projects {
        cfg.projects.remove(key);
    }
    for cat in &mut cfg.categories {
        cat.project_keys.retain(|k| !projects.contains(k));
    }
    cfg.hubs.retain(|h| !hubs.contains(&h.id));
    (projects.len() + hubs.len()) as u32
}

/// Bilan des purges que l'interface n'a pas encore pris.
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    /// Configuration à jour, absente si rien n'a changé.
    pub config: Option<Config>,
    pub trashed: u32,
    /// Projets et hubs archivés oubliés (plus aucune conversation dans les archives).
    pub forgotten: u32,
    /// Nombre de jours du réglage lors de la dernière purge.
    pub days: u32,
    /// Conversations restées dans les archives (code `archives.restoreItemFailed`), chacune
    /// signalée une seule fois.
    pub errors: Vec<String>,
    /// Échec de l'enregistrement de la configuration.
    pub failure: Option<String>,
}

#[derive(Default)]
pub struct PurgeWorker {
    waker: Mutex<Option<Sender<()>>>,
    pending: Mutex<Option<Report>>,
    shown: Mutex<HashSet<String>>,
}

impl PurgeWorker {
    pub fn set_waker(&self, tx: Sender<()>) {
        *self.waker.lock().unwrap() = Some(tx);
    }

    /// Relance la purge tout de suite (réglage modifié).
    pub fn wake(&self) {
        if let Some(tx) = self.waker.lock().unwrap().as_ref() {
            let _ = tx.send(());
        }
    }

    /// Ajoute le résultat d'une purge au bilan en attente. Renvoie vrai s'il y a quelque
    /// chose à montrer.
    pub fn add(&self, days: u32, config: Option<Config>, trashed: u32, forgotten: u32, errors: Vec<String>, failure: Option<String>) -> bool {
        let fresh: Vec<String> = {
            let mut shown = self.shown.lock().unwrap();
            errors.into_iter().filter(|e| shown.insert(e.clone())).collect()
        };
        if config.is_none() && trashed == 0 && forgotten == 0 && fresh.is_empty() && failure.is_none() {
            return false;
        }
        let mut pending = self.pending.lock().unwrap();
        let r = pending.get_or_insert_with(Report::default);
        r.days = days;
        r.trashed += trashed;
        r.forgotten += forgotten;
        r.errors.extend(fresh);
        if config.is_some() {
            r.config = config;
        }
        if failure.is_some() {
            r.failure = failure;
        }
        true
    }

    pub fn take(&self) -> Option<Report> {
        self.pending.lock().unwrap().take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{Category, Hub, HubArchive, ProjectArchive, ProjectPrefs};

    fn entry(id: &str, at: u64) -> ArchiveEntry {
        ArchiveEntry { session_id: id.into(), archived_at: at, ..Default::default() }
    }

    #[test]
    fn reports_accumulate_and_errors_show_once() {
        let w = PurgeWorker::default();
        assert!(!w.add(15, None, 0, 0, vec![], None));
        assert!(w.add(15, None, 2, 0, vec!["e".into()], None));
        assert!(!w.add(15, None, 0, 0, vec!["e".into()], None));
        assert!(w.add(20, Some(Config::default()), 1, 1, vec![], None));
        let r = w.take().unwrap();
        assert_eq!((r.days, r.trashed, r.forgotten, r.errors, r.config.is_some()), (20, 3, 1, vec!["e".to_string()], true));
        assert!(w.take().is_none());
    }

    #[test]
    fn cutoff_is_clamped() {
        assert_eq!(cutoff(20 * DAY_MS, 15), 5 * DAY_MS);
        assert_eq!(cutoff(20 * DAY_MS, 0), 19 * DAY_MS);
        assert_eq!(cutoff(DAY_MS, 15), 0);
    }

    #[test]
    fn only_old_conversations_expire() {
        let cfg = Config { archives: vec![entry("vieille", 10), entry("recente", 100)], ..Default::default() };
        let ids: Vec<String> = expired_conversations(&cfg, 50).into_iter().map(|a| a.session_id).collect();
        assert_eq!(ids, vec!["vieille"]);
    }

    #[test]
    fn forgets_old_empty_projects_and_hubs_only() {
        let mut cfg = Config { archives: vec![entry("reste", 10)], ..Default::default() };
        let project = |at: u64, ids: &[&str]| ProjectPrefs {
            archived: Some(ProjectArchive { archived_at: at, session_ids: ids.iter().map(|s| s.to_string()).collect() }),
            ..Default::default()
        };
        cfg.projects.insert("vide".into(), project(10, &["partie"]));
        cfg.projects.insert("plein".into(), project(10, &["reste"]));
        cfg.projects.insert("recent".into(), project(100, &[]));
        cfg.projects.insert("actif".into(), ProjectPrefs::default());
        cfg.categories = vec![Category { project_keys: vec!["vide".into(), "actif".into()], ..Default::default() }];
        let hub = |id: &str, at: u64| Hub {
            id: id.into(),
            archived: Some(HubArchive { archived_at: at, session_ids: vec![] }),
            ..Default::default()
        };
        cfg.hubs = vec![hub("vieux", 10), hub("neuf", 100), Hub { id: "vivant".into(), ..Default::default() }];

        assert_eq!(forget_expired_containers(&mut cfg, 50), 2);
        let mut keys: Vec<&String> = cfg.projects.keys().collect();
        keys.sort();
        assert_eq!(keys, vec!["actif", "plein", "recent"]);
        assert_eq!(cfg.categories[0].project_keys, vec!["actif"]);
        let hubs: Vec<&str> = cfg.hubs.iter().map(|h| h.id.as_str()).collect();
        assert_eq!(hubs, vec!["neuf", "vivant"]);
    }
}

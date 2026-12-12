//! Mise à la Corbeille automatique des archives anciennes.
//!
//! Une conversation archivée depuis plus de `days` jours part dans la Corbeille (récupérable,
//! voir `actions::trash_archive`). Un projet ou un hub archivé depuis plus de `days` jours
//! dont il ne reste plus aucune conversation dans les archives disparaît de l'app : ses
//! préférences sont oubliées (son dossier n'est pas touché). Le réglage (activé, nombre de
//! jours) vit dans l'interface, qui appelle la purge au démarrage puis toutes les heures.

use crate::config::{ArchiveEntry, Config};
use std::collections::HashSet;

/// Bornes du nombre de jours (l'interface borne aussi le champ).
pub const DAYS_MIN: u32 = 1;
pub const DAYS_MAX: u32 = 3650;

const DAY_MS: u64 = 24 * 60 * 60 * 1000;

/// Date avant laquelle une archive est expirée.
pub fn cutoff(now: u64, days: u32) -> u64 {
    now.saturating_sub(u64::from(days.clamp(DAYS_MIN, DAYS_MAX)) * DAY_MS)
}

/// Conversations archivées avant `cutoff`, à mettre à la Corbeille.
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{Category, Hub, HubArchive, ProjectArchive, ProjectPrefs};

    fn entry(id: &str, at: u64) -> ArchiveEntry {
        ArchiveEntry { session_id: id.into(), archived_at: at, ..Default::default() }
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

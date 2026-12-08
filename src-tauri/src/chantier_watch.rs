//! Surveillance du `.scratch/` des projets dont la vue Chantier est ouverte (voir
//! `.scratch/chantier/spec.md`, « Mise à jour »).
//!
//! La vue demande la surveillance en s'ouvrant (`chantier_watch`) et la rend en se fermant
//! (`chantier_unwatch`) ; un compteur par projet garde la surveillance tant qu'une vue au moins
//! la demande. À chaque changement sous `.scratch/` (après un anti-rebond court), l'évènement
//! [`EVENT`] porte le dossier du projet : la vue relit alors le chantier. L'app n'écrit jamais
//! dans `.scratch/`.
//!
//! Le dossier du projet est surveillé à plat (création ou suppression de `.scratch` lui-même),
//! et `.scratch` en profondeur quand il existe ; cette seconde surveillance est reposée après
//! chaque rafale de changements si `.scratch` vient d'apparaître.

use notify::{RecursiveMode, Watcher};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// Évènement envoyé à l'interface, avec le dossier du projet tel que la vue l'a donné.
pub const EVENT: &str = "chantier-changed";

/// Silence attendu avant de relire : une écriture d'éditeur fait plusieurs évènements.
const QUIET: Duration = Duration::from_millis(150);
/// Attente maximale pendant une rafale continue, pour que la vue suive en moins d'une seconde.
const MAX_WAIT: Duration = Duration::from_millis(500);

enum Msg {
    Changed,
    Stop,
}

struct Watch {
    /// Vues qui demandent la surveillance de ce projet.
    count: usize,
    tx: mpsc::Sender<Msg>,
}

/// Surveillances en cours, par dossier de projet.
#[derive(Default)]
pub struct BoardWatches(Mutex<HashMap<String, Watch>>);

impl BoardWatches {
    /// Une vue de plus sur ce projet : surveillance lancée à la première.
    pub fn watch(&self, app: &AppHandle, project: &str) {
        let mut map = self.0.lock().unwrap();
        if let Some(w) = map.get_mut(project) {
            w.count += 1;
            return;
        }
        if let Some(tx) = start(app.clone(), project) {
            map.insert(project.to_string(), Watch { count: 1, tx });
        }
    }

    /// Une vue de moins sur ce projet : surveillance arrêtée à la dernière.
    pub fn unwatch(&self, project: &str) {
        let mut map = self.0.lock().unwrap();
        let Some(w) = map.get_mut(project) else { return };
        w.count = w.count.saturating_sub(1);
        if w.count == 0 {
            if let Some(w) = map.remove(project) {
                let _ = w.tx.send(Msg::Stop);
            }
        }
    }

    /// Arrête toutes les surveillances (module désactivé).
    pub fn clear(&self) {
        for (_, w) in self.0.lock().unwrap().drain() {
            let _ = w.tx.send(Msg::Stop);
        }
    }
}

/// Le chemin d'un évènement concerne-t-il le chantier du projet (`.scratch` ou dessous) ?
pub fn concerns_board(project: &Path, path: &Path) -> bool {
    path.starts_with(project.join(crate::chantier::SCRATCH))
}

/// Après un premier changement, attend `quiet` sans nouveau changement (au plus `max` en
/// tout). Faux : arrêt demandé, ou plus personne pour envoyer.
fn settle(rx: &mpsc::Receiver<Msg>, quiet: Duration, max: Duration) -> bool {
    let until = Instant::now() + max;
    loop {
        let Some(left) = until.checked_duration_since(Instant::now()) else { return true };
        match rx.recv_timeout(quiet.min(left)) {
            Ok(Msg::Changed) => continue,
            Ok(Msg::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => return false,
            Err(mpsc::RecvTimeoutError::Timeout) => return true,
        }
    }
}

/// Lance la surveillance d'un projet ; `None` si le dossier ne peut pas être surveillé.
fn start(app: AppHandle, project: &str) -> Option<mpsc::Sender<Msg>> {
    let root = PathBuf::from(project);
    let scratch = root.join(crate::chantier::SCRATCH);
    let (tx, rx) = mpsc::channel::<Msg>();
    let tx_events = tx.clone();
    let filter_root = root.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if res.is_ok_and(|e| e.paths.iter().any(|p| concerns_board(&filter_root, p))) {
            let _ = tx_events.send(Msg::Changed);
        }
    })
    .ok()?;
    watcher.watch(&root, RecursiveMode::NonRecursive).ok()?;
    let mut watched = watcher.watch(&scratch, RecursiveMode::Recursive).is_ok();
    let key = project.to_string();
    std::thread::spawn(move || loop {
        match rx.recv() {
            Ok(Msg::Changed) => {}
            Ok(Msg::Stop) | Err(_) => return,
        }
        if !settle(&rx, QUIET, MAX_WAIT) {
            return;
        }
        // `.scratch` créé ou supprimé : surveillance en profondeur posée ou retirée.
        if scratch.is_dir() {
            if !watched {
                watched = watcher.watch(&scratch, RecursiveMode::Recursive).is_ok();
            }
        } else if watched {
            let _ = watcher.unwatch(&scratch);
            watched = false;
        }
        let _ = app.emit(EVENT, &key);
    });
    Some(tx)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_scratch_paths_concern_the_board() {
        let p = Path::new("/projets/app");
        assert!(concerns_board(p, Path::new("/projets/app/.scratch")));
        assert!(concerns_board(p, Path::new("/projets/app/.scratch/lot/issues/01-a.md")));
        assert!(!concerns_board(p, Path::new("/projets/app/package.json")));
        assert!(!concerns_board(p, Path::new("/projets/app/.scratchpad/x.md")));
        assert!(!concerns_board(p, Path::new("/projets/autre/.scratch/lot/spec.md")));
    }

    #[test]
    fn settle_waits_for_quiet_and_stops() {
        let (tx, rx) = mpsc::channel();
        for _ in 0..5 {
            tx.send(Msg::Changed).unwrap();
        }
        assert!(settle(&rx, Duration::from_millis(20), Duration::from_secs(1)), "rafale absorbée puis silence");
        assert!(rx.try_recv().is_err(), "rafale entièrement consommée");

        tx.send(Msg::Changed).unwrap();
        tx.send(Msg::Stop).unwrap();
        assert!(!settle(&rx, Duration::from_millis(20), Duration::from_secs(1)), "arrêt pendant l'attente");

        drop(tx);
        assert!(!settle(&rx, Duration::from_millis(20), Duration::from_secs(1)), "plus d'émetteur");
    }

    #[test]
    fn settle_gives_up_after_max_during_a_continuous_burst() {
        let (tx, rx) = mpsc::channel();
        let feeder = std::thread::spawn(move || {
            for _ in 0..50 {
                if tx.send(Msg::Changed).is_err() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(5));
            }
        });
        let start = Instant::now();
        assert!(settle(&rx, Duration::from_millis(50), Duration::from_millis(100)));
        assert!(start.elapsed() < Duration::from_millis(200));
        drop(rx);
        feeder.join().unwrap();
    }
}

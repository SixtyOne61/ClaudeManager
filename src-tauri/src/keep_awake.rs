//! Ordinateur tenu éveillé tant qu'un travail lancé par l'app tourne (file de tickets du
//! Chantier, exécution d'une tâche planifiée) : Windows `SetThreadExecutionState` tenu par un
//! fil dédié, macOS `caffeinate -i`. L'écran peut s'éteindre.
//!
//! Partagé : chaque demandeur le tient et le relâche sous son propre nom, et l'ordinateur n'est
//! relâché que quand plus personne ne le tient.

use std::collections::HashSet;
use std::sync::Mutex;

/// État géré par Tauri.
#[derive(Default)]
pub struct KeepAwake(Mutex<State>);

#[derive(Default)]
struct State {
    owners: HashSet<String>,
    hold: Option<Hold>,
}

impl KeepAwake {
    /// `owner` tient l'ordinateur éveillé (`on`) ou le relâche. Sans effet si rien ne change.
    pub fn set(&self, owner: &str, on: bool) {
        let mut state = self.0.lock().unwrap();
        if on {
            state.owners.insert(owner.to_string());
        } else {
            state.owners.remove(owner);
        }
        match (state.owners.is_empty(), state.hold.is_some()) {
            (false, false) => state.hold = Hold::start(),
            (true, true) => {
                if let Some(h) = state.hold.take() {
                    h.stop();
                }
            }
            _ => {}
        }
    }
}

#[cfg(windows)]
struct Hold(std::sync::mpsc::Sender<()>);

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
struct Hold(std::process::Child);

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
struct Hold;

#[cfg(not(any(windows, target_os = "macos")))]
impl Hold {
    fn start() -> Option<Self> {
        None
    }
    fn stop(self) {}
}

#[cfg(all(test, any(windows, target_os = "macos")))]
mod tests {
    use super::*;

    #[test]
    fn released_only_when_nobody_holds_it() {
        let awake = KeepAwake::default();
        let held = || awake.0.lock().unwrap().hold.is_some();
        awake.set("queue", true);
        awake.set("scheduledTasks", true);
        awake.set("scheduledTasks", true);
        awake.set("queue", false);
        assert!(held());
        awake.set("queue", false);
        assert!(held());
        awake.set("scheduledTasks", false);
        assert!(!held());
        awake.set("queue", true);
        assert!(held());
        awake.set("queue", false);
        assert!(!held());
    }
}

//! Lancement d'une commande de vérification par le shell ([`shell`]), sans fenêtre, sortie
//! bornée. Au-delà du délai, ou dès que `cancelled` répond vrai, elle est arrêtée avec ses
//! processus enfants. Partagé par les vérifications de fin de tour et par le module Review
//! (review/check.rs) : chacun gère ses propres annulations.

use crate::process::{kill_tree, shell, Keep, Pipes};
use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};

/// Délai maximal d'une vérification.
pub const TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// Temps laissé aux lecteurs de sortie après la fin du processus.
const READER_GRACE: Duration = Duration::from_secs(2);
/// Fin de la sortie gardée (en caractères).
pub const MAX_OUTPUT_CHARS: usize = 8_000;
/// Fin de la sortie lue (en octets) : de quoi couper ensuite à [`MAX_OUTPUT_CHARS`] caractères.
const MAX_OUTPUT_BYTES: usize = MAX_OUTPUT_CHARS * 4;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Passed,
    /// Code de sortie non nul (`None` : processus tué par un signal), fin de la sortie.
    Failed { code: Option<i32>, output: String },
    /// Délai dépassé : la commande a été arrêtée.
    TimedOut { output: String },
    /// « Interrompre » pendant la vérification.
    Cancelled,
    /// La commande n'a pas pu être lancée.
    NotStarted { error: String },
    /// Le processus lancé n'a plus pu être suivi (erreur de `try_wait`) : il a été arrêté.
    Lost { error: String, output: String },
}

/// Lance `command` dans `cwd` et attend sa fin (au plus `timeout`). `cancelled` : interrogé
/// régulièrement, arrête la commande.
pub fn run(command: &str, cwd: &Path, timeout: Duration, cancelled: impl Fn() -> bool) -> Outcome {
    let mut child = match shell(command).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() {
        Ok(c) => c,
        Err(e) => return Outcome::NotStarted { error: e.to_string() },
    };
    let pipes = Pipes::read(&mut child, Keep::Tail(MAX_OUTPUT_BYTES));
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(Some(status)),
            Ok(None) => {}
            Err(e) => {
                kill_tree(&mut child);
                break Err(e.to_string());
            }
        }
        if cancelled() {
            kill_tree(&mut child);
            return Outcome::Cancelled;
        }
        if start.elapsed() >= timeout {
            kill_tree(&mut child);
            break Ok(None);
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    let text = pipes.finish(READER_GRACE);
    match status {
        Ok(Some(s)) if s.success() => Outcome::Passed,
        Ok(Some(s)) => Outcome::Failed { code: s.code(), output: text },
        Ok(None) => Outcome::TimedOut { output: text },
        Err(error) => Outcome::Lost { error, output: text },
    }
}

/// Fin de `output`, coupée à [`MAX_OUTPUT_CHARS`] caractères.
pub fn tail(output: &str) -> String {
    let output = output.trim_end();
    let count = output.chars().count();
    if count <= MAX_OUTPUT_CHARS {
        return output.to_string();
    }
    let rest: String = output.chars().skip(count - MAX_OUTPUT_CHARS).collect();
    format!("…\n{rest}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn runs_through_the_shell() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(run("echo ok", dir.path(), TIMEOUT, || false), Outcome::Passed);
        match run("echo boom && exit 3", dir.path(), TIMEOUT, || false) {
            Outcome::Failed { code, output } => {
                assert_eq!(code, Some(3));
                assert!(output.contains("boom"));
            }
            other => panic!("{other:?}"),
        }
        // Programme entre guillemets suivi d'un argument entre guillemets : `cmd /C` sans `/S`
        // retirait le premier et le dernier guillemet.
        let quoted = if cfg!(windows) { r#""cmd" /c "exit 0""# } else { r#""sh" -c "exit 0""# };
        assert_eq!(run(quoted, dir.path(), TIMEOUT, || false), Outcome::Passed);
    }

    #[test]
    fn background_process_holding_the_pipe_does_not_block() {
        let dir = tempfile::tempdir().unwrap();
        // Le processus de fond garde stdout/stderr ouverts : la fin du shell suffit.
        let cmd = if cfg!(windows) { "start /b ping -n 30 127.0.0.1 & echo ok" } else { "(sleep 30 &) ; echo ok" };
        let start = Instant::now();
        assert_eq!(run(cmd, dir.path(), TIMEOUT, || false), Outcome::Passed);
        assert!(start.elapsed() < READER_GRACE + Duration::from_secs(8));
    }

    #[test]
    fn timeout_stops_the_command() {
        let dir = tempfile::tempdir().unwrap();
        let slow = if cfg!(windows) { "ping -n 30 127.0.0.1 > nul" } else { "sleep 30" };
        let start = Instant::now();
        assert!(matches!(run(slow, dir.path(), Duration::from_millis(500), || false), Outcome::TimedOut { .. }));
        assert!(start.elapsed() < Duration::from_secs(15));
    }

    #[test]
    fn cancel_stops_the_command() {
        let dir = tempfile::tempdir().unwrap();
        let slow = if cfg!(windows) { "ping -n 30 127.0.0.1 > nul" } else { "sleep 30" };
        let start = Instant::now();
        assert_eq!(run(slow, dir.path(), TIMEOUT, || start.elapsed() > Duration::from_millis(300)), Outcome::Cancelled);
        assert!(start.elapsed() < Duration::from_secs(15));
    }
}

//! Commande de vérification d'un projet (`cargo test`, `npm run check`…), lancée par l'app
//! avant chaque message au reviewer : il n'a pas de shell, mais il reçoit le résultat. Un
//! échec réel vaut mieux que des remarques spéculatives.
//!
//! La commande passe par le shell (`cmd /C` sous Windows, `sh -c` ailleurs), dans le dossier
//! de l'auteur, sans fenêtre. Au-delà du délai, ou sur « Interrompre » ([`cancel`]), elle est
//! arrêtée avec ses processus enfants.

use std::collections::HashSet;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// Délai maximal d'une vérification.
pub const TIMEOUT: Duration = Duration::from_secs(10 * 60);
/// Temps laissé aux lecteurs de sortie après la fin du processus.
const READER_GRACE: Duration = Duration::from_secs(2);
/// Fin de la sortie gardée pour le reviewer (en caractères).
const MAX_OUTPUT_CHARS: usize = 8_000;

/// Résultat d'une vérification.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Passed,
    /// Code de sortie non nul (`None` : processus tué par un signal), sortie complète.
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

/// Vérifications à arrêter (clé : identifiant de l'auteur).
fn cancelled() -> &'static Mutex<HashSet<String>> {
    static SET: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    SET.get_or_init(Default::default)
}

/// Arrête la vérification en cours de cette review, s'il y en a une.
pub fn cancel(key: &str) {
    cancelled().lock().unwrap().insert(key.to_string());
}

fn shell(command: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = Command::new("cmd");
        cmd.arg("/C").raw_arg(command).creation_flags(CREATE_NO_WINDOW);
        cmd
    }
    #[cfg(not(windows))]
    {
        use std::os::unix::process::CommandExt;
        let mut cmd = Command::new("sh");
        cmd.args(["-c", command]).process_group(0);
        cmd
    }
}

/// Lance `command` dans `cwd` et attend sa fin (au plus `timeout`). `key` : identifiant de la
/// review, pour [`cancel`].
pub fn run(key: &str, command: &str, cwd: &Path, timeout: Duration) -> Outcome {
    cancelled().lock().unwrap().remove(key);
    let mut child = match shell(command).current_dir(cwd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() {
        Ok(c) => c,
        Err(e) => return Outcome::NotStarted { error: e.to_string() },
    };
    // Sortie et erreurs dans un même tampon, dans l'ordre d'arrivée (à peu près).
    let output = Arc::new(Mutex::new(Vec::<u8>::new()));
    // Chaque lecteur signale sa fin : on n'attend pas un tuyau gardé ouvert par un processus resté
    // en arrière-plan (serveur de compilation, démon…).
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    let readers: Vec<_> = [child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>)]
        .into_iter()
        .flatten()
        .map(|mut pipe| {
            let output = output.clone();
            let done = done_tx.clone();
            std::thread::spawn(move || {
                let mut buf = [0u8; 8192];
                while let Ok(n) = pipe.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    output.lock().unwrap().extend_from_slice(&buf[..n]);
                }
                let _ = done.send(());
            })
        })
        .collect();
    drop(done_tx);
    let reader_count = readers.len();
    let start = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(Some(status)),
            Ok(None) => {}
            Err(e) => {
                crate::process::kill_tree(&mut child);
                break Err(e.to_string());
            }
        }
        if cancelled().lock().unwrap().remove(key) {
            crate::process::kill_tree(&mut child);
            return Outcome::Cancelled;
        }
        if start.elapsed() >= timeout {
            crate::process::kill_tree(&mut child);
            break Ok(None);
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    // Le processus a fini : on laisse au plus `READER_GRACE` pour vider les tuyaux, puis on
    // garde ce qui est lu et on abandonne les lecteurs encore bloqués.
    let deadline = Instant::now() + READER_GRACE;
    for _ in 0..reader_count {
        if done_rx.recv_timeout(deadline.saturating_duration_since(Instant::now())).is_err() {
            break;
        }
    }
    drop(readers);
    let text = String::from_utf8_lossy(&output.lock().unwrap()).replace("\r\n", "\n");
    match status {
        Ok(Some(s)) if s.success() => Outcome::Passed,
        Ok(Some(s)) => Outcome::Failed { code: s.code(), output: text },
        Ok(None) => Outcome::TimedOut { output: text },
        Err(error) => Outcome::Lost { error, output: text },
    }
}

/// Fin de `output`, coupée à [`MAX_OUTPUT_CHARS`] caractères.
fn tail(output: &str) -> String {
    let output = output.trim_end();
    let count = output.chars().count();
    if count <= MAX_OUTPUT_CHARS {
        return output.to_string();
    }
    let rest: String = output.chars().skip(count - MAX_OUTPUT_CHARS).collect();
    format!("…\n{rest}")
}

/// Section du message au reviewer. Vide pour une vérification interrompue.
pub fn report(command: &str, outcome: &Outcome) -> String {
    let command = command.trim();
    let block = |output: &str| format!("Fin de la sortie (stdout et stderr) :\n\n````\n{}\n````", tail(output));
    let rule = "Un échec de vérification lié au changement est une remarque `blocking`.";
    match outcome {
        Outcome::Passed => format!("Vérification `{command}` : OK"),
        Outcome::Failed { code, output } => {
            let code = code.map_or_else(|| "processus arrêté".to_string(), |c| format!("code de sortie {c}"));
            format!("Vérification `{command}` lancée par l'app : échec ({code}). {rule}\n\n{}", block(output))
        }
        Outcome::TimedOut { output } => format!(
            "Vérification `{command}` lancée par l'app : délai dépassé ({} minutes), elle a été arrêtée. {rule}\n\n{}",
            TIMEOUT.as_secs() / 60,
            block(output)
        ),
        Outcome::NotStarted { error } => format!("Vérification `{command}` : la commande n'a pas pu être lancée ({error})."),
        Outcome::Lost { error, output } => format!(
            "Vérification `{command}` lancée par l'app : processus perdu ({error}), elle a été arrêtée. Son résultat est inconnu.\n\n{}",
            block(output)
        ),
        Outcome::Cancelled => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn report_success_failure_timeout() {
        assert_eq!(report(" cargo test ", &Outcome::Passed), "Vérification `cargo test` : OK");
        let long = format!("début\n{}\nfin de la sortie", "x".repeat(20_000));
        let r = report("npm test", &Outcome::Failed { code: Some(1), output: long });
        assert!(r.contains("échec (code de sortie 1)"));
        assert!(r.contains("`blocking`"));
        assert!(r.contains("````\n…\n"));
        assert!(r.ends_with("fin de la sortie\n````"));
        assert!(!r.contains("début"));
        assert!(r.len() < MAX_OUTPUT_CHARS + 500);
        let t = report("npm test", &Outcome::TimedOut { output: "lent".into() });
        assert!(t.contains("délai dépassé (10 minutes)"));
        assert!(t.contains("````\nlent\n````"));
        assert_eq!(report("x", &Outcome::Cancelled), "");
    }

    #[test]
    fn runs_through_the_shell() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(run("t1", "echo ok", dir.path(), TIMEOUT), Outcome::Passed);
        match run("t2", "echo boom && exit 3", dir.path(), TIMEOUT) {
            Outcome::Failed { code, output } => {
                assert_eq!(code, Some(3));
                assert!(output.contains("boom"));
            }
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn background_process_holding_the_pipe_does_not_block() {
        let dir = tempfile::tempdir().unwrap();
        let cmd = if cfg!(windows) { "start /b ping -n 30 127.0.0.1 > nul & echo ok" } else { "(sleep 30 &) ; echo ok" };
        // Le processus de fond garde stdout/stderr ouverts : la fin du shell suffit.
        let cmd = if cfg!(windows) { "start /b ping -n 30 127.0.0.1 & echo ok" } else { cmd };
        let start = Instant::now();
        assert_eq!(run("t4", cmd, dir.path(), TIMEOUT), Outcome::Passed);
        assert!(start.elapsed() < READER_GRACE + Duration::from_secs(8));
    }

    #[test]
    fn timeout_stops_the_command() {
        let dir = tempfile::tempdir().unwrap();
        let slow = if cfg!(windows) { "ping -n 30 127.0.0.1 > nul" } else { "sleep 30" };
        let start = Instant::now();
        assert!(matches!(run("t3", slow, dir.path(), Duration::from_millis(500)), Outcome::TimedOut { .. }));
        assert!(start.elapsed() < Duration::from_secs(15));
    }
}

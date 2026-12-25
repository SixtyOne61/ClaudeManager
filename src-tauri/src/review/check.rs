//! Commande de vérification d'un projet (`cargo test`, `npm run check`…), lancée par l'app
//! avant chaque message au reviewer : il n'a pas de shell, mais il reçoit le résultat. Un
//! échec réel vaut mieux que des remarques spéculatives.
//!
//! La commande est lancée par checks/runner.rs, dans le dossier de l'auteur ; « Interrompre »
//! ([`cancel`]) l'arrête.

use crate::checks::runner::{self, tail};
pub use crate::checks::runner::{Outcome, TIMEOUT};
use std::collections::HashSet;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

/// Vérifications à arrêter (clé : identifiant de l'auteur).
fn cancelled() -> &'static Mutex<HashSet<String>> {
    static SET: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    SET.get_or_init(Default::default)
}

/// Arrête la vérification en cours de cette review, s'il y en a une.
pub fn cancel(key: &str) {
    cancelled().lock().unwrap().insert(key.to_string());
}

/// Lance `command` dans `cwd` et attend sa fin (au plus `timeout`). `key` : identifiant de la
/// review, pour [`cancel`].
pub fn run(key: &str, command: &str, cwd: &Path, timeout: Duration) -> Outcome {
    cancelled().lock().unwrap().remove(key);
    runner::run(command, cwd, timeout, || cancelled().lock().unwrap().remove(key))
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
    use crate::checks::runner::MAX_OUTPUT_CHARS;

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
}

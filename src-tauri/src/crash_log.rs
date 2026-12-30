//! Journal de plantage : une panique arrête l'app (`panic = "abort"`, voir Cargo.toml), mais laisse
//! d'abord un fichier dans `%APPDATA%\claude-manager\crashes\`. Rien n'est envoyé.
//!
//! - `<origine>-<date en ms>-<pid>.txt` : date, version, fil, emplacement, message et pile. Origine :
//!   `app`, ou la sous-commande (`hook`, `statusline`, `trash`). Les [`MAX_LOGS`] derniers de chaque
//!   origine sont gardés : une ligne d'état qui échoue en boucle n'efface pas les journaux de l'app.
//! - `pending` : nom du dernier journal de l'app pas encore signalé. L'interface le prend au
//!   démarrage suivant ([`take_pending`]), donc une seule fois.
//!
//! Rien n'est écrit sur la sortie standard, que Claude Code lit pour `hook` et `statusline`.

use crate::fsutil::now_ms;
use std::backtrace::Backtrace;
use std::io::Write;
use std::panic::PanicHookInfo;
use std::path::{Path, PathBuf};

/// Origine des journaux de l'app elle-même, les seuls signalés dans l'interface.
pub const APP: &str = "app";
const MAX_LOGS: usize = 10;
const MAX_MESSAGE_CHARS: usize = 500;
const MAX_STACK_CHARS: usize = 64 * 1024;
const PENDING: &str = "pending";

fn crashes_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("crashes")
}

/// À appeler en premier dans le processus : toute panique, dans n'importe quel fil, est journalisée.
pub fn install(app_dir: &Path, origin: &'static str) {
    let dir = crashes_dir(app_dir);
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        // Un échec d'écriture est ignoré : une panique ici cacherait la première.
        let _ = write_log(&dir, origin, info);
        previous(info);
    }));
}

fn write_log(dir: &Path, origin: &str, info: &PanicHookInfo) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let now = now_ms();
    let name = format!("{origin}-{now:013}-{}.txt", std::process::id());
    let payload = info.payload();
    let message = payload.downcast_ref::<&str>().copied().or_else(|| payload.downcast_ref::<String>().map(String::as_str)).unwrap_or("?");
    let mut file = std::fs::OpenOptions::new().create(true).append(true).open(dir.join(&name))?;
    writeln!(
        file,
        "Claude Manager {} ({origin}, {} {})\nDate: {}\nThread: {}\nLocation: {}\nMessage: {}\n",
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH,
        utc_date(now),
        std::thread::current().name().unwrap_or("?"),
        info.location().map(|l| l.to_string()).unwrap_or_else(|| "?".into()),
        safe_message(message),
    )?;
    if origin == APP {
        std::fs::write(dir.join(PENDING), &name)?;
    }
    prune(dir, origin);
    // La pile en dernier : l'essentiel est déjà écrit si sa lecture échoue.
    let stack = Backtrace::force_capture().to_string();
    writeln!(file, "Stack:\n{}", stack.chars().take(MAX_STACK_CHARS).collect::<String>())?;
    file.sync_all()
}

/// Message sans le texte manipulé : quand un découpage de chaîne échoue, Rust cite la chaîne, qui
/// peut venir d'une conversation. L'emplacement et les indices suffisent.
fn safe_message(message: &str) -> String {
    let end = ["; it is inside ", " of `", " when slicing `"].iter().filter_map(|m| message.find(m)).min();
    let kept = end.map_or(message, |i| &message[..i]);
    let mut out: String = kept.chars().take(MAX_MESSAGE_CHARS).collect();
    if out.len() < message.len() {
        out.push('…');
    }
    out
}

/// Ne garde que les [`MAX_LOGS`] derniers journaux de cette origine.
fn prune(dir: &Path, origin: &str) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut names: Vec<String> = entries.flatten().filter_map(|e| e.file_name().into_string().ok()).filter(|n| is_log(n, origin)).collect();
    // La date a une largeur fixe : l'ordre des noms est celui des dates.
    names.sort_unstable_by(|a, b| b.cmp(a));
    for name in names.iter().skip(MAX_LOGS) {
        let _ = std::fs::remove_file(dir.join(name));
    }
}

/// `name` est-il un nom de journal de cette origine (et rien d'autre : ni chemin, ni autre fichier) ?
fn is_log(name: &str, origin: &str) -> bool {
    name.strip_prefix(origin)
        .and_then(|n| n.strip_prefix('-'))
        .and_then(|n| n.strip_suffix(".txt"))
        .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit() || b == b'-'))
}

/// Journal du dernier plantage de l'app pas encore signalé, qui ne le sera plus.
pub fn take_pending(app_dir: &Path) -> Option<String> {
    let dir = crashes_dir(app_dir);
    let name = std::fs::read_to_string(dir.join(PENDING)).ok()?;
    // Pas supprimable : ne rien dire plutôt que de le répéter à chaque démarrage.
    std::fs::remove_file(dir.join(PENDING)).ok()?;
    log_path(app_dir, &name).map(|_| name)
}

/// Chemin d'un journal de l'app, s'il existe.
pub fn log_path(app_dir: &Path, name: &str) -> Option<PathBuf> {
    Some(crashes_dir(app_dir).join(name)).filter(|p| is_log(name, APP) && p.is_file())
}

/// `2026-12-30 20:04:18 UTC`
fn utc_date(ms: u64) -> String {
    let secs = ms / 1000;
    // Jours depuis le 1er mars de l'an 0, par cycles de 400 ans : le 29 février finit l'année.
    let days = secs / 86_400 + 719_468;
    let (era, doe) = (days / 146_097, days % 146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = era * 400 + yoe + u64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02} UTC", secs / 3600 % 24, secs / 60 % 60, secs % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    const DIR_VAR: &str = "CM_CRASH_TEST_DIR";
    const ORIGIN_VAR: &str = "CM_CRASH_TEST_ORIGIN";

    /// Lancé par [`crash`] dans un autre processus : le hook de panique vaut pour tout le processus.
    #[test]
    #[ignore = "lancé par les autres tests"]
    fn child_panics() {
        let Some(dir) = std::env::var_os(DIR_VAR) else { return };
        let origin = if std::env::var(ORIGIN_VAR).unwrap() == APP { APP } else { "hook" };
        install(Path::new(&dir), origin);
        let text = String::from("é texte secret de la conversation");
        let cut = std::hint::black_box(1);
        let _ = std::thread::Builder::new().name("fil-de-test".into()).spawn(move || text[cut..].len()).unwrap().join();
    }

    fn crash(dir: &Path, origin: &str) {
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "crash_log::tests::child_panics", "--ignored", "--nocapture"])
            .env(DIR_VAR, dir)
            .env(ORIGIN_VAR, origin)
            .output()
            .unwrap();
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(!stdout.contains("panicked") && !stdout.contains("Location:"), "{stdout}");
    }

    fn logs(dir: &Path) -> Vec<String> {
        let entries = std::fs::read_dir(crashes_dir(dir)).unwrap();
        entries.map(|e| e.unwrap().file_name().into_string().unwrap()).filter(|n| n.ends_with(".txt")).collect()
    }

    #[test]
    fn app_panic_is_logged_and_reported_once() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(take_pending(tmp.path()), None);
        crash(tmp.path(), APP);
        let name = take_pending(tmp.path()).unwrap();
        assert_eq!(logs(tmp.path()), std::slice::from_ref(&name));
        let log = std::fs::read_to_string(log_path(tmp.path(), &name).unwrap()).unwrap();
        for part in [env!("CARGO_PKG_VERSION"), "Date: 20", "Thread: fil-de-test", "crash_log.rs:", "Message: ", "byte", "Stack:\n"] {
            assert!(log.contains(part), "{part} absent de {log}");
        }
        assert!(!log.contains("secret"), "{log}");
        assert_eq!(take_pending(tmp.path()), None);
    }

    #[test]
    fn subcommand_panic_is_logged_but_not_reported() {
        let tmp = tempfile::tempdir().unwrap();
        crash(tmp.path(), "hook");
        assert!(is_log(&logs(tmp.path())[0], "hook"));
        assert_eq!(take_pending(tmp.path()), None);
    }

    #[test]
    fn prune_keeps_the_latest_of_each_origin() {
        let tmp = tempfile::tempdir().unwrap();
        for i in 0..MAX_LOGS + 3 {
            std::fs::write(tmp.path().join(format!("hook-{i:013}-1.txt")), "").unwrap();
        }
        std::fs::write(tmp.path().join("app-0000000000000-1.txt"), "").unwrap();
        prune(tmp.path(), "hook");
        assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), MAX_LOGS + 1);
        assert!(!tmp.path().join("hook-0000000000002-1.txt").exists());
        assert!(tmp.path().join("hook-0000000000003-1.txt").exists());
    }

    #[test]
    fn log_path_refuses_other_files() {
        let tmp = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(crashes_dir(tmp.path())).unwrap();
        std::fs::write(tmp.path().join("config.json"), "{}").unwrap();
        for name in ["../config.json", "app-../../config.json", "app-1-1.txt", PENDING, ""] {
            assert_eq!(log_path(tmp.path(), name), None, "{name}");
        }
    }

    #[test]
    fn messages_are_bounded_and_dates_readable() {
        assert_eq!(safe_message("called `Option::unwrap()` on a `None` value"), "called `Option::unwrap()` on a `None` value");
        assert_eq!(safe_message("begin <= end (4 <= 2) when slicing `secret`"), "begin <= end (4 <= 2)…");
        assert_eq!(safe_message(&"é".repeat(MAX_MESSAGE_CHARS + 1)).chars().count(), MAX_MESSAGE_CHARS + 1);
        assert_eq!(utc_date(0), "1970-01-01 00:00:00 UTC");
        assert_eq!(utc_date(951_782_400_000), "2000-02-29 00:00:00 UTC");
        assert_eq!(utc_date(1_798_675_199_000), "2026-12-30 23:59:59 UTC");
    }
}

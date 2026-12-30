//! Lancement des processus de l'app : sans fenêtre, par le shell, lecture bornée de leur sortie,
//! arrêt avec tous leurs descendants, et recherche de Git Bash.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Sous Windows, le processus s'ouvre sans console (`CREATE_NO_WINDOW`). Ailleurs, rien.
pub fn no_window(cmd: &mut Command) -> &mut Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    cmd
}

/// Le shell, sans fenêtre. Sous Windows, `/S /C "<commande>"` : `cmd` retire seulement les
/// guillemets extérieurs, et une commande qui commence par un chemin entre guillemets
/// (`"C:\…\UnrealEditor.exe" … {old} {new}`) garde tous les siens. Sous Unix, `sh -c` dans son
/// propre groupe de processus (pour [`kill_tree`]).
pub fn shell(command: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let mut cmd = Command::new("cmd");
        cmd.raw_arg(format!("/S /C \"{command}\""));
        no_window(&mut cmd);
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

/// Temps laissé aux lecteurs de [`output`] après la fin du processus.
const OUTPUT_GRACE: Duration = Duration::from_secs(2);

/// Lance `program args` dans `cwd`, sans fenêtre, avec `stdin` éventuel, et attend sa fin.
/// `limit` : délai maximal ; au-delà, le processus et ses enfants sont arrêtés et l'erreur est de
/// type `TimedOut`. Un processus resté en arrière-plan qui garde les tuyaux ouverts n'est pas attendu.
/// `PWD` vaut `cwd` : `p4` cherche son `P4CONFIG` à partir de `PWD` s'il existe (hérité d'un
/// shell), pas du dossier courant réel.
pub fn output(program: &str, args: &[&str], cwd: &Path, stdin: Option<&str>, limit: Option<Duration>) -> std::io::Result<std::process::Output> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .current_dir(cwd)
        .env("PWD", cwd)
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Son propre groupe, pour que `kill_tree` arrête aussi ses enfants.
    #[cfg(not(windows))]
    if limit.is_some() {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let start = Instant::now();
    let mut child = no_window(&mut cmd).spawn()?;
    if let (Some(data), Some(mut pipe)) = (stdin, child.stdin.take()) {
        let data = data.to_string();
        std::thread::spawn(move || {
            use std::io::Write;
            let _ = pipe.write_all(data.as_bytes());
        });
    }
    let stdout = Pipes::of([child.stdout.take().map(|s| Box::new(s) as Pipe)], Keep::Head(usize::MAX));
    let stderr = Pipes::of([child.stderr.take().map(|s| Box::new(s) as Pipe)], Keep::Head(usize::MAX));
    let status = match limit {
        None => child.wait()?,
        Some(limit) => wait_at_most(&mut child, start, limit)?,
    };
    let deadline = Instant::now() + OUTPUT_GRACE;
    Ok(std::process::Output { status, stdout: stdout.finish_bytes(deadline), stderr: stderr.finish_bytes(deadline) })
}

/// Attend la fin de `child`, lancé à `start`, au plus `limit` ; au-delà, l'arrête avec ses enfants.
fn wait_at_most(child: &mut Child, start: Instant, limit: Duration) -> std::io::Result<std::process::ExitStatus> {
    // Pas court au début : la plupart des commandes git durent quelques millisecondes.
    let mut step = Duration::from_millis(1);
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return Ok(status),
            Ok(None) => {}
            Err(e) => {
                kill_tree(child);
                return Err(e);
            }
        }
        let left = limit.saturating_sub(start.elapsed());
        if left.is_zero() {
            kill_tree(child);
            return Err(std::io::Error::new(std::io::ErrorKind::TimedOut, format!("no response after {} s", limit.as_secs_f32())));
        }
        std::thread::sleep(step.min(left));
        step = (step * 2).min(Duration::from_millis(10));
    }
}

type Pipe = Box<dyn Read + Send>;

/// Partie de la sortie gardée par [`Pipes`] ; le reste est lu et jeté, pour ne jamais bloquer
/// le processus sur un tuyau plein.
#[derive(Clone, Copy)]
pub enum Keep {
    /// Les premiers octets.
    Head(usize),
    /// Les derniers octets.
    Tail(usize),
}

/// Lecture des tuyaux d'un processus (stdout et stderr avec [`Pipes::read`]) dans un même tampon,
/// dans l'ordre d'arrivée (à peu près), par un fil par tuyau.
pub struct Pipes {
    output: Arc<Mutex<Vec<u8>>>,
    done: Receiver<()>,
    readers: usize,
    keep: Keep,
}

impl Pipes {
    /// Prend les tuyaux `stdout` et `stderr` de `child` et les lit jusqu'à leur fermeture.
    pub fn read(child: &mut Child, keep: Keep) -> Self {
        Self::of([child.stdout.take().map(|s| Box::new(s) as Pipe), child.stderr.take().map(|s| Box::new(s) as Pipe)], keep)
    }

    fn of<const N: usize>(pipes: [Option<Pipe>; N], keep: Keep) -> Self {
        let output = Arc::new(Mutex::new(Vec::<u8>::new()));
        let (done_tx, done) = std::sync::mpsc::channel::<()>();
        let mut readers = 0;
        for mut pipe in pipes.into_iter().flatten() {
            readers += 1;
            let (output, done_tx) = (output.clone(), done_tx.clone());
            std::thread::spawn(move || {
                let mut buf = [0u8; 8192];
                while let Ok(n) = pipe.read(&mut buf) {
                    if n == 0 {
                        break;
                    }
                    let mut out = output.lock().unwrap();
                    match keep {
                        Keep::Head(max) => {
                            let room = max.saturating_sub(out.len());
                            out.extend_from_slice(&buf[..n.min(room)]);
                        }
                        Keep::Tail(max) => {
                            out.extend_from_slice(&buf[..n]);
                            // Retrait par blocs : on ne décale pas le tampon à chaque lecture.
                            if out.len() > max * 2 {
                                let excess = out.len() - max;
                                out.drain(..excess);
                            }
                        }
                    }
                }
                let _ = done_tx.send(());
            });
        }
        Self { output, done, readers, keep }
    }

    /// Sortie lue, en texte (`\r\n` → `\n`), une fois le processus fini. Les lecteurs ont au
    /// plus `grace` pour vider les tuyaux : un processus resté en arrière-plan (serveur de
    /// compilation, démon…) peut les garder ouverts ; ils sont alors abandonnés.
    pub fn finish(self, grace: Duration) -> String {
        self.wait_closed(Instant::now() + grace);
        let out = self.output.lock().unwrap();
        let out = match self.keep {
            Keep::Tail(max) => &out[out.len().saturating_sub(max)..],
            Keep::Head(_) => &out[..],
        };
        String::from_utf8_lossy(out).replace("\r\n", "\n")
    }

    /// Comme [`Pipes::finish`], en octets, avec une heure limite. Pour [`Keep::Head`].
    fn finish_bytes(self, deadline: Instant) -> Vec<u8> {
        self.wait_closed(deadline);
        std::mem::take(&mut *self.output.lock().unwrap())
    }

    /// Attend que tous les tuyaux soient fermés, au plus jusqu'à `deadline`.
    fn wait_closed(&self, deadline: Instant) {
        for _ in 0..self.readers {
            if self.done.recv_timeout(deadline.saturating_duration_since(Instant::now())).is_err() {
                break;
            }
        }
    }
}

/// Arrête le processus et ses enfants, puis attend sa fin. `cmd /C cargo test` lance `cargo`,
/// qui lance les tests ; `cmd /c claude.cmd` lance `node`. Sous Unix, le processus doit avoir
/// été lancé dans son propre groupe (`process_group(0)`).
pub fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        let _ = no_window(Command::new("taskkill").args(["/T", "/F", "/PID", &child.id().to_string()])).output();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-KILL", &format!("-{}", child.id())]).output();
    }
    let _ = child.kill();
    let _ = child.wait();
}

pub fn in_path(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|d| d.join(name)).find(|p| p.is_file())
}

/// Hors Windows : le bash du système.
#[cfg(not(windows))]
pub fn find_bash() -> Option<PathBuf> {
    ["/bin/bash", "/usr/bin/bash"].into_iter().map(PathBuf::from).find(|p| p.is_file()).or_else(|| in_path("bash"))
}

/// Git Bash, comme Claude Code (jamais le bash de `System32`, qui est WSL) :
/// `CLAUDE_CODE_GIT_BASH_PATH`, sinon à côté du `git.exe` du `PATH`, sinon les emplacements
/// d'installation habituels.
#[cfg(windows)]
pub fn find_bash() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("CLAUDE_CODE_GIT_BASH_PATH").map(PathBuf::from).filter(|p| p.is_file()) {
        return Some(p);
    }
    let mut candidates = Vec::new();
    if let Some(git) = in_path("git.exe") {
        // `Git\cmd\git.exe`, `Git\bin\git.exe` ou `Git\mingw64\bin\git.exe` → `Git\bin\bash.exe`.
        for up in git.ancestors().skip(2).take(2) {
            candidates.push(up.join(r"bin\bash.exe"));
        }
    }
    for var in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)", "LOCALAPPDATA"] {
        if let Some(base) = std::env::var_os(var).map(PathBuf::from) {
            candidates.push(base.join(r"Git\bin\bash.exe"));
            candidates.push(base.join(r"Programs\Git\bin\bash.exe"));
        }
    }
    candidates.into_iter().find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_all(keep: Keep) -> String {
        // 20 000 lignes numérotées : bien plus que les limites testées.
        let cmd = if cfg!(windows) { "for /L %i in (1,1,20000) do @echo %i" } else { "seq 1 20000" };
        let mut child = shell(cmd).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
        let pipes = Pipes::read(&mut child, keep);
        child.wait().unwrap();
        pipes.finish(Duration::from_secs(5))
    }

    #[test]
    fn pipes_keep_head_or_tail_only() {
        let head = read_all(Keep::Head(100));
        assert!(head.len() <= 100 && head.len() > 50, "{head:?}");
        assert!(head.starts_with("1\n2\n"), "{head:?}");
        let tail = read_all(Keep::Tail(100));
        assert!(tail.len() <= 100);
        assert!(tail.ends_with("19999\n20000\n"), "{tail:?}");
    }

    /// `script` lancé par un script du shell, dans `dir`.
    fn output_of(dir: &Path, script: &str, stdin: Option<&str>, limit: Option<Duration>) -> std::io::Result<std::process::Output> {
        let file = dir.join(if cfg!(windows) { "essai.cmd" } else { "essai.sh" });
        std::fs::write(&file, if cfg!(windows) { format!("@echo off\r\n{script}\r\n") } else { format!("{script}\n") }).unwrap();
        let file = file.to_string_lossy();
        if cfg!(windows) { output("cmd", &["/C", &file], dir, stdin, limit) } else { output("sh", &[&file], dir, stdin, limit) }
    }

    #[test]
    fn output_stops_a_slow_command_with_its_children() {
        let dir = tempfile::tempdir().unwrap();
        // L'enfant écrirait `fini` au bout de 3 s s'il survivait.
        let script = if cfg!(windows) { "cmd /C \"ping -n 4 127.0.0.1 >nul & echo x>fini\"" } else { "sh -c 'sleep 3; echo x >fini'\ntrue" };
        let start = Instant::now();
        let err = output_of(dir.path(), script, None, Some(Duration::from_millis(700))).unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::TimedOut);
        assert!(start.elapsed() < Duration::from_millis(2900), "{:?}", start.elapsed());
        std::thread::sleep(Duration::from_secs(5).saturating_sub(start.elapsed()));
        assert!(!dir.path().join("fini").exists());
    }

    #[test]
    fn output_reads_big_outputs_whole() {
        let dir = tempfile::tempdir().unwrap();
        let script = if cfg!(windows) { "for /L %%i in (1,1,20000) do @(echo %%i& echo e%%i>&2)" } else { "seq 1 20000; seq 1 20000 | sed 's/^/e/' >&2" };
        for limit in [None, Some(Duration::from_secs(60))] {
            let out = output_of(dir.path(), script, None, limit).unwrap();
            let lines = |b: &[u8]| String::from_utf8_lossy(b).lines().map(|l| l.trim_end().to_string()).collect::<Vec<_>>();
            let (o, e) = (lines(&out.stdout), lines(&out.stderr));
            assert_eq!((o.len(), o.last().map(String::as_str)), (20000, Some("20000")));
            assert_eq!((e.len(), e.last().map(String::as_str)), (20000, Some("e20000")));
        }
    }

    #[test]
    fn output_of_a_normal_command() {
        let dir = tempfile::tempdir().unwrap();
        let script = if cfg!(windows) { "sort\r\necho oups>&2\r\nexit /b 3" } else { "cat\necho oups >&2\nexit 3" };
        for limit in [None, Some(Duration::from_secs(60))] {
            let out = output_of(dir.path(), script, Some("bonjour\n"), limit).unwrap();
            assert_eq!(out.status.code(), Some(3));
            assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "bonjour");
            assert_eq!(String::from_utf8_lossy(&out.stderr).trim(), "oups");
        }
        assert_eq!(output("programme-introuvable-xyz", &[], dir.path(), None, None).unwrap_err().kind(), std::io::ErrorKind::NotFound);
    }

    #[test]
    fn output_does_not_wait_for_a_background_process() {
        let dir = tempfile::tempdir().unwrap();
        // Le processus d'arrière-plan hérite des tuyaux et les garde ouverts.
        let script = if cfg!(windows) { "start /b ping -n 9 127.0.0.1\r\necho ok" } else { "sleep 8 &\necho ok" };
        for limit in [None, Some(Duration::from_secs(60))] {
            let start = Instant::now();
            let out = output_of(dir.path(), script, None, limit).unwrap();
            assert!(start.elapsed() < Duration::from_secs(6), "{:?}", start.elapsed());
            assert!(String::from_utf8_lossy(&out.stdout).contains("ok"));
        }
    }
}

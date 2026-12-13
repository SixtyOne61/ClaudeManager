//! Diff graphique par outil externe (ADR 0006, `.scratch/diff-externe/spec.md`) : lancement de
//! l'outil configuré pour un fichier, et dossiers temporaires des fichiers « avant ».
//!
//! `%TEMP%\claude-manager\diff\<conversation>\` reçoit les versions de base extraites par
//! [`super::base_file`] ; il est vidé à la clôture de la review et au démarrage de l'app.

use super::Repo;
use crate::config::{expand, opens_unreal_editor, tool_for, ExternalDiffTool, DIFF_NEW_VAR, DIFF_OLD_VAR};
use crate::ui_error::ui_err;
use serde_json::json;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Temps pendant lequel on surveille l'outil lancé : s'il s'arrête en erreur avant, on le dit ;
/// au-delà, on le considère démarré (UnrealEditor met environ une minute à afficher le diff).
pub const START_WAIT: Duration = Duration::from_secs(5);
/// Sortie gardée d'un outil (le reste est lu et jeté, pour ne jamais bloquer l'outil).
const MAX_OUTPUT_BYTES: usize = 64 * 1024;
/// Temps laissé pour lire la fin de la sortie d'un outil qui s'est arrêté.
const READER_GRACE: Duration = Duration::from_millis(500);

/// Ouvre le diff de `file` (relatif à `repo.root`, séparateurs `/`) avec le premier outil de
/// `tools` qui lui correspond : version de base écrite dans le dossier de la conversation
/// `session_id` (celle de l'auteur, vidée à la clôture de la review), fichier « après » tel
/// qu'il est sur le disque, commande lancée dans `project_dir` (voir [`launch`]). Commande
/// qui lance UnrealEditor : d'abord l'éditeur ouvert sur le projet du fichier (voir
/// [`super::unreal::open`]), la commande seulement si aucun ne répond.
pub fn open(tools: &[ExternalDiffTool], repo: &Repo, project_dir: &Path, session_id: &str, file: &str) -> Result<(), String> {
    let tool = tool_for(tools, file).ok_or_else(|| ui_err("vcs.noDiffTool", json!({ "path": file })))?;
    if !plain_id(session_id) {
        return Err(ui_err("actions.invalidSessionId", json!({ "id": session_id })));
    }
    let old = super::base_file(repo, file, &conversation_dir(session_id))?;
    let new = file.split('/').filter(|s| !s.is_empty()).fold(repo.root.clone(), |p, s| p.join(s));
    if opens_unreal_editor(&tool.command) {
        if let super::unreal::Outcome::Opened = super::unreal::open(&old, &new)? {
            return Ok(());
        }
    }
    launch(&expand(&tool.command), &[(DIFF_OLD_VAR, &old), (DIFF_NEW_VAR, &new)], project_dir, START_WAIT)
}

/// Lance `command` par le shell (`cmd /C` sans fenêtre, `sh -c` ailleurs) dans `cwd`, avec les
/// variables d'environnement `env` en plus, détaché,
/// et le surveille au plus `wait` : arrêt avec un code non nul (ou lancement impossible) →
/// erreur avec le code et la sortie brute ; arrêt normal ou toujours en cours → `Ok`. Le
/// processus n'est jamais arrêté ; sa sortie est lue (et jetée) jusqu'à sa fin.
pub fn launch(command: &str, env: &[(&str, &Path)], cwd: &Path, wait: Duration) -> Result<(), String> {
    let mut child = shell(command)
        .envs(env.iter().copied())
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| ui_err("vcs.launchFailed", json!({ "program": command, "detail": e.to_string() })))?;
    // Les tuyaux sont vidés jusqu'à leur fermeture, même après le délai : un outil qui écrit
    // beaucoup ne se bloque jamais sur un tuyau plein. Seul le début est gardé.
    let output = Arc::new(Mutex::new(Vec::<u8>::new()));
    let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
    let pipes = [child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>), child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>)];
    let mut readers = 0;
    for mut pipe in pipes.into_iter().flatten() {
        readers += 1;
        let (output, done) = (output.clone(), done_tx.clone());
        std::thread::spawn(move || {
            let mut buf = [0u8; 8192];
            while let Ok(n) = pipe.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let mut out = output.lock().unwrap();
                let room = MAX_OUTPUT_BYTES.saturating_sub(out.len());
                out.extend_from_slice(&buf[..n.min(room)]);
            }
            let _ = done.send(());
        });
    }
    drop(done_tx);
    // Un fil attend la fin du processus (et la recueille, même longtemps après le délai).
    let (status_tx, status_rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = status_tx.send(child.wait());
    });
    let status = match status_rx.recv_timeout(wait) {
        Ok(Ok(status)) => status,
        // Toujours en cours : l'outil a démarré.
        Err(_) => return Ok(()),
        Ok(Err(e)) => return Err(ui_err("vcs.launchFailed", json!({ "program": command, "detail": e.to_string() }))),
    };
    if status.success() {
        return Ok(());
    }
    let deadline = Instant::now() + READER_GRACE;
    for _ in 0..readers {
        if done_rx.recv_timeout(deadline.saturating_duration_since(Instant::now())).is_err() {
            break;
        }
    }
    let text = String::from_utf8_lossy(&output.lock().unwrap()).replace("\r\n", "\n").trim().to_string();
    let code = status.code().map_or_else(|| "?".to_string(), |c| c.to_string());
    Err(ui_err("vcs.diffToolFailed", json!({ "code": code, "detail": text })))
}

/// Le shell, sans fenêtre (diff externe et vérification de la review). Sous Windows, `/S /C "<commande>"` : `cmd` retire seulement les
/// guillemets extérieurs, et une commande qui commence par un chemin entre guillemets
/// (`"C:\…\UnrealEditor.exe" … {old} {new}`) garde tous les siens.
pub fn shell(command: &str) -> Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let mut cmd = Command::new("cmd");
        cmd.raw_arg(format!("/S /C \"{command}\"")).creation_flags(CREATE_NO_WINDOW);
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

/// Un identifiant de conversation utilisable comme nom de dossier sous [`temp_root`] : ni vide,
/// ni `.`/`..`, ni séparateur.
fn plain_id(session_id: &str) -> bool {
    !session_id.is_empty() && session_id != "." && session_id != ".." && !session_id.contains(['/', '\\', ':'])
}

/// `%TEMP%\claude-manager\diff\` : racine de tous les fichiers « avant ».
pub fn temp_root() -> PathBuf {
    std::env::temp_dir().join("claude-manager").join("diff")
}

/// `%TEMP%\claude-manager\diff\<conversation>\` (non créé).
pub fn conversation_dir(session_id: &str) -> PathBuf {
    temp_root().join(session_id)
}

/// Supprime les fichiers « avant » de la conversation `session_id` (clôture de la review).
/// Dossier absent : rien à faire.
pub fn clear_conversation(session_id: &str) -> std::io::Result<()> {
    clear_conversation_in(&temp_root(), session_id)
}

/// Supprime tout `%TEMP%\claude-manager\diff\` (démarrage de l'app).
pub fn clear_all() -> std::io::Result<()> {
    remove_dir(&temp_root())
}

/// [`clear_conversation`] sous `root`. Un identifiant vide ou qui n'est pas un simple nom de
/// dossier (`..`, séparateurs) est refusé : on ne supprime jamais `root` ni hors de `root`.
fn clear_conversation_in(root: &Path, session_id: &str) -> std::io::Result<()> {
    if !plain_id(session_id) {
        return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "identifiant de conversation invalide"));
    }
    remove_dir(&root.join(session_id))
}

/// `remove_dir_all`, dossier absent compris comme un succès.
fn remove_dir(dir: &Path) -> std::io::Result<()> {
    match std::fs::remove_dir_all(dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        r => r,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn launch_failing_tool_gives_code_and_output() {
        let dir = tempfile::tempdir().unwrap();
        let err = launch("echo boom && exit 3", &[], dir.path(), Duration::from_secs(5)).unwrap_err();
        let v: serde_json::Value = serde_json::from_str(&err).unwrap();
        assert_eq!(v["uiError"], "vcs.diffToolFailed");
        assert_eq!(v["params"]["code"], "3");
        assert!(v["params"]["detail"].as_str().unwrap().contains("boom"), "{err}");
        // Arrêt normal dans le délai : pas d'erreur.
        launch("echo ok", &[], dir.path(), Duration::from_secs(5)).unwrap();
    }

    #[test]
    fn launch_does_not_wait_for_a_long_tool() {
        let dir = tempfile::tempdir().unwrap();
        let slow = if cfg!(windows) { "ping -n 10 127.0.0.1" } else { "sleep 10" };
        let start = Instant::now();
        launch(slow, &[], dir.path(), Duration::from_millis(800)).unwrap();
        assert!(start.elapsed() < Duration::from_secs(4), "{:?}", start.elapsed());
    }

    #[test]
    #[cfg(windows)]
    fn launch_keeps_quotes_of_a_quoted_program() {
        // `"C:\…\outil.exe" "a" "b"` : sans `/S /C "…"`, `cmd` retirerait le premier et le
        // dernier guillemet de la ligne.
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("un dossier");
        std::fs::create_dir(&sub).unwrap();
        std::fs::write(sub.join("outil.cmd"), "@echo %~1 / %~2\r\n@exit /b 7\r\n").unwrap();
        let cmd = expand(&format!("\"{}\" {{old}} {{new}}", sub.join("outil.cmd").display()));
        let env = [(DIFF_OLD_VAR, Path::new(r"C:\a b\X#3.uasset")), (DIFF_NEW_VAR, Path::new(r"C:\c d\X.uasset"))];
        let err = launch(&cmd, &env, dir.path(), Duration::from_secs(5)).unwrap_err();
        let v: serde_json::Value = serde_json::from_str(&err).unwrap();
        assert_eq!(v["params"]["code"], "7", "{err}");
        assert_eq!(v["params"]["detail"], r"C:\a b\X#3.uasset / C:\c d\X.uasset");
    }

    #[test]
    #[cfg(windows)]
    fn launch_passes_file_names_literally() {
        let dir = tempfile::tempdir().unwrap();
        // `%1` garde les guillemets : le `&` du nom n'y coupe pas la ligne de `echo`.
        std::fs::write(dir.path().join("outil.cmd"), "@echo %1\r\n@exit /b 7\r\n").unwrap();
        let cmd = expand(&format!("\"{}\" {{old}}", dir.path().join("outil.cmd").display()));
        let name = r"C:\a %OS% & b\X%PATH%!x!.uasset";
        let err = launch(&cmd, &[(DIFF_OLD_VAR, Path::new(name))], dir.path(), Duration::from_secs(5)).unwrap_err();
        let v: serde_json::Value = serde_json::from_str(&err).unwrap();
        assert_eq!(v["params"]["detail"], format!("\"{name}\""), "{err}");
    }

    #[test]
    #[cfg(not(windows))]
    fn launch_does_not_evaluate_file_names() {
        let dir = tempfile::tempdir().unwrap();
        let name = "/r/$(touch pwned) `touch x` $HOME.uasset";
        let err = launch(&expand("echo {old}; exit 7"), &[(DIFF_OLD_VAR, Path::new(name))], dir.path(), Duration::from_secs(5)).unwrap_err();
        let v: serde_json::Value = serde_json::from_str(&err).unwrap();
        assert_eq!(v["params"]["detail"], name, "{err}");
        assert!(!dir.path().join("pwned").exists());
    }

    #[test]
    fn open_needs_a_matching_tool() {
        let dir = tempfile::tempdir().unwrap();
        let repo = Repo::none(dir.path());
        let tools = vec![ExternalDiffTool { pattern: "*.uasset".into(), command: "x {old} {new}".into() }];
        let err = open(&tools, &repo, dir.path(), "c1", "src/a.rs").unwrap_err();
        assert!(err.contains("vcs.noDiffTool"), "{err}");
        let err = open(&tools, &repo, dir.path(), "..", "a.uasset").unwrap_err();
        assert!(err.contains("invalidSessionId"), "{err}");
        let err = open(&tools, &repo, dir.path(), "c1", "a.uasset").unwrap_err();
        assert!(err.contains("vcs.noVcs"), "{err}");
    }

    #[test]
    fn clears_one_conversation_only() {
        let root = tempfile::tempdir().unwrap();
        for id in ["a", "b"] {
            std::fs::create_dir_all(root.path().join(id).join("sous")).unwrap();
            std::fs::write(root.path().join(id).join("Base#3.uasset"), b"x").unwrap();
        }
        clear_conversation_in(root.path(), "a").unwrap();
        assert!(!root.path().join("a").exists());
        assert!(root.path().join("b").join("Base#3.uasset").exists());
    }

    #[test]
    fn missing_conversation_dir_is_ok() {
        let root = tempfile::tempdir().unwrap();
        clear_conversation_in(root.path(), "absente").unwrap();
        clear_conversation_in(&root.path().join("racine-absente"), "absente").unwrap();
        remove_dir(&root.path().join("racine-absente")).unwrap();
    }

    #[test]
    fn refuses_ids_that_escape_the_conversation_dir() {
        let root = tempfile::tempdir().unwrap();
        std::fs::write(root.path().join("garde"), b"x").unwrap();
        for id in ["", ".", "..", "../x", "a/b", "a\\b", "C:"] {
            assert!(clear_conversation_in(root.path(), id).is_err(), "{id:?}");
        }
        assert!(root.path().join("garde").exists());
    }
}

//! Arrêt d'un processus lancé par l'app avec tous ses descendants.

use std::process::{Child, Command};

/// Arrête le processus et ses enfants, puis attend sa fin. `cmd /C cargo test` lance `cargo`,
/// qui lance les tests ; `cmd /c claude.cmd` lance `node`. Sous Unix, le processus doit avoir
/// été lancé dans son propre groupe (`process_group(0)`).
pub fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("taskkill").args(["/T", "/F", "/PID", &child.id().to_string()]).creation_flags(0x0800_0000).output();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("kill").args(["-KILL", &format!("-{}", child.id())]).output();
    }
    let _ = child.kill();
    let _ = child.wait();
}

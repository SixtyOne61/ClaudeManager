// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `claude-manager.exe hook` / `statusline` : appelés par Claude Code (hooks, ligne
    // d'état) ; `trash` : par Claude, dans une tâche planifiée. Pas de fenêtre.
    if let Some(code) = claude_manager_lib::run_subcommand() {
        std::process::exit(code);
    }
    claude_manager_lib::run()
}

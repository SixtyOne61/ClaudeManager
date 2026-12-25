//! Liste de vérifications proposée pour un projet sans réglage, sans appel à un modèle :
//! commandes que Claude a déjà lancées (history.rs) et fichiers du projet (files.rs). Rien n'est
//! lancé ici, ni avant que l'utilisateur ait validé la liste (ADR 0013).

mod command;
mod files;
mod history;

pub use history::HistoryCache;

use super::Check;
use std::collections::BTreeSet;
use std::path::Path;

/// Propositions au plus.
const MAX_ITEMS: usize = 8;

/// Commande proposable.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Candidate {
    command: String,
    /// Relatif à la racine, séparateurs `/`.
    dir: String,
    patterns: Vec<String>,
    /// Ce qu'elle vérifie (voir [`command::Cmd::keys`]).
    keys: BTreeSet<String>,
}

/// Vérifications à proposer, aucune validée. D'abord les commandes vues dans plusieurs
/// conversations, puis celles des fichiers du projet, puis celles vues une seule fois.
/// `projects` : dossier des conversations de Claude Code.
pub fn detect(root: &Path, projects: &Path, cache: &HistoryCache, now: u64) -> Vec<Check> {
    let (mut list, mut rare) = (Vec::new(), Vec::new());
    for (dir, cmd, count) in cache.commands(projects, &root.to_string_lossy(), now) {
        if let Some(c) = files::confirm(root, &dir, &cmd) {
            if count > 1 { list.push(c) } else { rare.push(c) }
        }
    }
    list.extend(files::declared(root));
    list.extend(rare);
    let mut out: Vec<Check> =
        distinct(list).into_iter().map(|c| Check { command: c.command, dir: c.dir, patterns: c.patterns, validated: false }).collect();
    out.truncate(MAX_ITEMS);
    out
}

/// Retire une commande qu'une autre du même dossier couvre : `npx tsc --noEmit` avec un
/// `npm run build` qui lance `tsc`. À égalité, la première reste.
fn distinct(list: Vec<Candidate>) -> Vec<Candidate> {
    let covered = |i: usize, c: &Candidate| {
        list.iter().enumerate().any(|(j, o)| j != i && o.dir == c.dir && c.keys.is_subset(&o.keys) && (c.keys != o.keys || j < i))
    };
    list.iter().enumerate().filter(|(i, c)| !covered(*i, c)).map(|(_, c)| c.clone()).collect()
}

/// Projet temporaire avec ces fichiers.
#[cfg(test)]
fn test_project(files: &[(&str, &str)]) -> tempfile::TempDir {
    let tmp = tempfile::tempdir().unwrap();
    for (path, text) in files {
        let path = tmp.path().join(path);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    tmp
}

/// Conversation `id` du projet `root` : appels Bash `(dossier, commande)`, tous réussis.
#[cfg(test)]
fn test_history(projects: &Path, root: &str, id: &str, calls: &[(&str, &str)]) -> std::path::PathBuf {
    use serde_json::json;
    let dir = projects.join(crate::sessions::encode_project_path(root));
    std::fs::create_dir_all(&dir).unwrap();
    let mut text = String::new();
    for (i, (cwd, command)) in calls.iter().enumerate() {
        let call = format!("{id}-{i}");
        let tool = json!({"type": "tool_use", "id": call, "name": "Bash", "input": {"command": command}});
        let result = json!({"type": "tool_result", "tool_use_id": call, "content": "ok"});
        text += &format!("{}\n", json!({"type": "assistant", "cwd": cwd, "message": {"content": [tool]}}));
        text += &format!("{}\n", json!({"type": "user", "cwd": cwd, "message": {"content": [result]}}));
    }
    let file = dir.join(format!("{id}.jsonl"));
    std::fs::write(&file, text).unwrap();
    file
}

#[cfg(test)]
mod tests {
    use super::*;

    const PACKAGE: &str = r#"{"scripts": {"dev": "vite", "build": "tsc && vite build", "test": "vitest run", "lint": "eslint ."}, "devDependencies": {"vitest": "5", "typescript": "6"}}"#;

    fn run(files: &[(&str, &str)], conversations: &[&[&str]]) -> Vec<(String, String)> {
        let project = test_project(files);
        let projects = tempfile::tempdir().unwrap();
        let root = project.path().to_string_lossy().to_string();
        for (i, commands) in conversations.iter().enumerate() {
            let calls: Vec<(&str, &str)> = commands.iter().map(|c| (root.as_str(), *c)).collect();
            test_history(projects.path(), &root, &format!("s{i}"), &calls);
        }
        let list = detect(project.path(), projects.path(), &HistoryCache::default(), crate::fsutil::now_ms());
        assert!(list.iter().all(|c| !c.validated && !c.patterns.is_empty()));
        list.into_iter().map(|c| (c.command, c.dir)).collect()
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    #[test]
    fn several_conversations_come_before_files() {
        let files = [("package.json", PACKAGE), ("src-tauri/Cargo.toml", "[package]")];
        assert_eq!(run(&files, &[]), pairs(&[("npm run build", ""), ("npm run lint", ""), ("npm test", ""), ("cargo test", "src-tauri")]));
        let both: &[&str] = &["cd src-tauri && cargo test --all-features | tail", "npx vitest run 2>&1"];
        // `npx vitest run` et `npm test` font la même chose : une seule fois.
        assert_eq!(
            run(&files, &[both, both]),
            pairs(&[("npx vitest run", ""), ("cargo test --all-features", "src-tauri"), ("npm run build", ""), ("npm run lint", "")])
        );
        // Vue une seule fois : la commande déclarée par le projet l'emporte.
        assert_eq!(run(&files, &[both]), run(&files, &[]));
    }

    #[test]
    fn covered_or_vanished_commands_are_left_out() {
        let past: &[&str] = &["npx tsc --noEmit", "npm run disparu:check", "npx jest", "cd src-tauri && cargo check", "cd absent && cargo clippy"];
        let files = [("package.json", PACKAGE), ("src-tauri/Cargo.toml", "[package]")];
        assert_eq!(run(&files, &[past, past]), run(&files, &[]));
    }

    #[test]
    fn nothing_without_project_files() {
        assert!(run(&[("README.md", "# x")], &[&["npm test", "make test"]]).is_empty());
    }

    fn check_this_repository(projects: &Path) {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let start = std::time::Instant::now();
        let list = detect(root, projects, &HistoryCache::default(), crate::fsutil::now_ms());
        println!("{list:#?}\n{:?}", start.elapsed());
        let count = |commands: &[&str], dir: &str| list.iter().filter(|c| commands.contains(&c.command.as_str()) && c.dir == dir).count();
        assert_eq!(count(&["npm test", "npx vitest run"], ""), 1);
        assert_eq!(count(&["npm run build"], ""), 1);
        assert_eq!(list.iter().filter(|c| c.command.starts_with("cargo test") && c.dir == "src-tauri").count(), 1);
    }

    #[test]
    fn this_repository() {
        check_this_repository(tempfile::tempdir().unwrap().path());
    }

    /// Avec les vraies conversations de la machine : `cargo test real_history -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_history() {
        check_this_repository(&dirs::home_dir().unwrap().join(".claude").join("projects"));
    }
}

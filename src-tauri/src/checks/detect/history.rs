//! Vérifications que Claude a lancées dans les conversations récentes du projet : appels des
//! outils Bash et PowerShell des `.jsonl`, sous-agents compris. Un appel refusé, ou dont le
//! programme est introuvable, ne compte pas.

use super::command::{lines, recognize, Cmd};
use crate::jsonl::Lines;
use crate::scanner::parallel_map;
use crate::sessions::{encode_project_path, file_stamp};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const RECENT_MS: u64 = 60 * 24 * 3600 * 1000;
/// Fichiers lus au plus, les plus récents d'abord.
const MAX_FILES: usize = 200;

/// Vérification lancée une fois.
#[derive(Debug, Clone)]
struct Ran {
    /// Identifiant de l'appel : une conversation dupliquée recopie ses lignes.
    call: String,
    /// Dossier complet.
    dir: String,
    cmd: Cmd,
}

/// Date, taille et commandes d'un fichier déjà lu.
type CachedFile = (u64, u64, Arc<Vec<Ran>>);

/// Commandes déjà lues, par fichier (date et taille), en mémoire seulement.
#[derive(Default)]
pub struct HistoryCache {
    files: Mutex<HashMap<PathBuf, CachedFile>>,
}

fn result_text(item: &Value) -> &str {
    item["content"].as_str().or_else(|| item["content"][0]["text"].as_str()).unwrap_or("")
}

fn really_ran(result: &Value) -> bool {
    let text = result_text(result);
    result["is_error"] != true || (text.starts_with("Exit code") && !text.starts_with("Exit code 127"))
}

/// Une ligne illisible ou un fichier incomplet n'empêche pas de lire le reste.
fn read(path: &Path) -> Vec<Ran> {
    let Some(mut file) = Lines::open(path) else { return Vec::new() };
    let mut waiting: HashMap<String, Vec<Ran>> = HashMap::new();
    let mut out = Vec::new();
    while let Some((_, _, line)) = file.next_line() {
        let call = line.contains("\"tool_use\"") && (line.contains("\"Bash\"") || line.contains("\"PowerShell\""));
        if !call && (waiting.is_empty() || !line.contains("\"tool_result\"")) {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        for item in v["message"]["content"].as_array().into_iter().flatten() {
            if item["type"] == "tool_result" {
                let ran = item["tool_use_id"].as_str().and_then(|id| waiting.remove(id));
                out.extend(ran.filter(|_| really_ran(item)).unwrap_or_default());
                continue;
            }
            let powershell = item["name"] == "PowerShell";
            if item["type"] != "tool_use" || !(powershell || item["name"] == "Bash") {
                continue;
            }
            let (Some(id), Some(text), Some(cwd)) = (item["id"].as_str(), item["input"]["command"].as_str(), v["cwd"].as_str()) else { continue };
            let ran: Vec<Ran> = lines(text, cwd, powershell)
                .into_iter()
                .filter_map(|l| recognize(&l.words).map(|cmd| Ran { call: id.into(), dir: l.dir, cmd }))
                .collect();
            if !ran.is_empty() {
                waiting.insert(id.into(), ran);
            }
        }
    }
    out
}

/// Fichiers récents des conversations du projet et de ses worktrees : `(conversation, fichier, date, taille)`.
fn recent_files(projects: &Path, root: &str, now: u64) -> Vec<(String, PathBuf, u64, u64)> {
    let key = encode_project_path(root).to_lowercase();
    let worktrees = format!("{key}--claude-worktrees-");
    let mut out = Vec::new();
    for d in std::fs::read_dir(projects).into_iter().flatten().flatten() {
        let name = d.file_name().to_string_lossy().to_lowercase();
        if name != key && !name.starts_with(&worktrees) {
            continue;
        }
        for path in std::fs::read_dir(d.path()).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "jsonl")) {
            let id = path.file_stem().unwrap_or_default().to_string_lossy().to_string();
            for f in crate::usage::subagent_files(&path.with_extension("")).into_iter().chain([path]) {
                if let Some((mtime, size)) = file_stamp(&f).filter(|(m, _)| m.saturating_add(RECENT_MS) >= now) {
                    out.push((id.clone(), f, mtime, size));
                }
            }
        }
    }
    out.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| a.1.cmp(&b.1)));
    out.truncate(MAX_FILES);
    out
}

/// `dir` relatif à la racine du projet, ou à celle d'un de ses worktrees.
fn relative(root: &str, dir: &str) -> Option<String> {
    let root = root.replace('\\', "/");
    let mut base = root.trim_end_matches('/').to_string();
    if let Some((_, w)) = crate::worktrees::detect(dir).filter(|(parent, _)| crate::fsutil::same_path(parent, &base)) {
        base = w.path.replace('\\', "/");
    }
    if crate::fsutil::same_path(dir, &base) {
        return Some(String::new());
    }
    crate::vcs::strip_dir_prefix(dir, &base).map(|d| d.trim_end_matches('/').to_string())
}

impl HistoryCache {
    /// Commandes lancées dans le projet : `(dossier relatif, commande, nombre de conversations)`,
    /// de la plus répandue à la plus rare.
    pub fn commands(&self, projects: &Path, root: &str, now: u64) -> Vec<(String, Cmd, usize)> {
        let files = recent_files(projects, root, now);
        let known = |(_, f, mtime, size): &(String, PathBuf, u64, u64)| {
            self.files.lock().unwrap().get(f).filter(|(m, s, _)| m == mtime && s == size).map(|(_, _, r)| r.clone())
        };
        let mut loaded: Vec<Option<Arc<Vec<Ran>>>> = files.iter().map(known).collect();
        let todo: Vec<usize> = (0..files.len()).filter(|i| loaded[*i].is_none()).collect();
        for (n, ran) in parallel_map(todo.len(), |n| Arc::new(read(&files[todo[n]].1))) {
            let (_, f, mtime, size) = &files[todo[n]];
            self.files.lock().unwrap().insert(f.clone(), (*mtime, *size, ran.clone()));
            loaded[todo[n]] = Some(ran);
        }
        // Du plus ancien au plus récent : un appel recopié compte pour l'original.
        let mut calls: HashMap<&str, &str> = HashMap::new();
        let mut seen: HashMap<(String, String), (Cmd, HashSet<&str>)> = HashMap::new();
        for ((id, ..), ran) in files.iter().zip(&loaded).rev() {
            for r in ran.iter().flat_map(|r| r.iter()) {
                if *calls.entry(&r.call).or_insert(id) != id.as_str() {
                    continue;
                }
                let full = if r.cmd.dir.is_empty() { r.dir.clone() } else { format!("{}/{}", r.dir, r.cmd.dir) };
                let Some(dir) = relative(root, &full).filter(|d| !d.split('/').any(|p| p == "..")) else { continue };
                seen.entry((r.cmd.command.clone(), dir)).or_insert_with(|| (r.cmd.clone(), HashSet::new())).1.insert(id);
            }
        }
        let mut out: Vec<_> = seen.into_iter().map(|((_, dir), (cmd, ids))| (dir, cmd, ids.len())).collect();
        out.sort_by(|a, b| b.2.cmp(&a.2).then_with(|| (&a.0, &a.1.command).cmp(&(&b.0, &b.1.command))));
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::checks::detect::test_history as history;
    use serde_json::json;

    const ROOT: &str = "C:/p";

    fn list(projects: &Path) -> Vec<(String, String, usize)> {
        HistoryCache::default().commands(projects, ROOT, crate::fsutil::now_ms()).into_iter().map(|(d, c, n)| (c.command, d, n)).collect()
    }

    #[test]
    fn groups_and_counts_by_conversation() {
        let tmp = tempfile::tempdir().unwrap();
        history(tmp.path(), ROOT, "a", &[("C:/p", "cd src-tauri && cargo test 2>&1 | tail"), ("C:/p/src-tauri", "cargo test"), ("C:/p", "npx vitest run | tail -3")]);
        history(tmp.path(), ROOT, "b", &[("C:/p", "cargo test --manifest-path src-tauri/Cargo.toml"), ("C:/ailleurs", "npm test")]);
        // Worktree : ramené au projet.
        history(tmp.path(), "C:/p/.claude/worktrees/w", "c", &[("C:/p/.claude/worktrees/w/src-tauri", "cargo test")]);
        history(tmp.path(), "C:/p2", "d", &[("C:/p2", "npm test")]);
        assert_eq!(list(tmp.path()), [("cargo test".into(), "src-tauri".into(), 3), ("npx vitest run".into(), String::new(), 1)]);
    }

    #[test]
    fn incomplete_or_refused_calls_are_ignored() {
        let tmp = tempfile::tempdir().unwrap();
        let file = history(tmp.path(), ROOT, "a", &[("C:/p", "npm test")]);
        let call = |id: &str, command: &str| json!({"type": "assistant", "cwd": ROOT, "message": {"content": [{"type": "tool_use", "id": id, "name": "Bash", "input": {"command": command}}]}}).to_string();
        let result = |id: &str, text: &str| json!({"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": id, "is_error": true, "content": text}]}}).to_string();
        let mut text = std::fs::read_to_string(&file).unwrap();
        for l in [
            "{\"tool_use\" \"Bash\" illisible".to_string(),
            call("r1", "npm run build"),
            result("r1", "The user doesn't want to proceed with this tool use."),
            call("r2", "cargo test"),
            result("r2", "Exit code 127\ncargo: command not found"),
            call("r3", "npm run lint"),
            result("r3", "Exit code 1\n3 problems"),
            call("r4", "npm run knip"),
        ] {
            text.push_str(&l);
            text.push('\n');
        }
        // Dernière ligne en cours d'écriture.
        text.push_str(&call("r5", "npm run check")[..60]);
        std::fs::write(&file, text).unwrap();
        assert_eq!(list(tmp.path()), [("npm run lint".into(), String::new(), 1), ("npm test".into(), String::new(), 1)]);
        assert!(list(&tmp.path().join("absent")).is_empty());
    }

    #[test]
    fn a_copied_conversation_counts_once() {
        let tmp = tempfile::tempdir().unwrap();
        let file = history(tmp.path(), ROOT, "a", &[("C:/p", "npm test")]);
        std::fs::copy(&file, file.with_file_name("b.jsonl")).unwrap();
        assert_eq!(list(tmp.path()), [("npm test".into(), String::new(), 1)]);
    }
}

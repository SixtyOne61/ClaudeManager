//! Serveurs MCP déclarés pour un projet, en LECTURE SEULE (infobulle du poids de départ).
//!
//! Claude Code les lit à trois endroits :
//!
//! - `~/.claude.json` → `mcpServers` : serveurs de l'utilisateur, pour tous les projets ;
//! - `~/.claude.json` → `projects["C:/chemin/du/projet"].mcpServers` : serveurs locaux au projet
//!   (clé : chemin du projet avec des `/`) ;
//! - `<projet>/.mcp.json` → `mcpServers` : serveurs partagés du projet, sauf ceux refusés
//!   (`disabledMcpjsonServers` de l'entrée du projet dans `~/.claude.json`).
//!
//! `~/.claude.json` est dans `CLAUDE_CONFIG_DIR` quand cette variable est définie.

use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

/// D'où vient la déclaration d'un serveur MCP.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum McpSource {
    /// `mcpServers` de `~/.claude.json` (tous les projets).
    User,
    /// `projects[…].mcpServers` de `~/.claude.json` (ce projet seulement).
    Local,
    /// `.mcp.json` du projet.
    Project,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServer {
    pub name: String,
    pub source: McpSource,
}

/// Fichier `.claude.json` de Claude Code.
fn claude_json_path() -> Option<PathBuf> {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(dir) => Some(PathBuf::from(dir).join(".claude.json")),
        None => dirs::home_dir().map(|h| h.join(".claude.json")),
    }
}

fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

/// Noms des serveurs d'un objet `mcpServers` (triés).
fn server_names(v: Option<&Value>) -> Vec<String> {
    let mut names: Vec<String> = v.and_then(Value::as_object).map(|o| o.keys().cloned().collect()).unwrap_or_default();
    names.sort();
    names
}

/// Chemin comparable : `/` partout, sans `/` final, insensible à la casse sous Windows.
fn normalize(path: &str) -> String {
    let p = path.replace('\\', "/");
    let p = p.trim_end_matches('/');
    if cfg!(windows) {
        p.to_lowercase()
    } else {
        p.to_string()
    }
}

/// Serveurs MCP du projet `project` d'après `claude_json` (contenu de `~/.claude.json`) et
/// `mcp_json` (contenu de `<projet>/.mcp.json`). Un nom déjà vu n'est pas répété.
pub fn servers(claude_json: Option<&Value>, mcp_json: Option<&Value>, project: &str) -> Vec<McpServer> {
    let wanted = normalize(project);
    let entry = claude_json
        .and_then(|c| c.get("projects"))
        .and_then(Value::as_object)
        .and_then(|ps| ps.iter().find(|(k, _)| normalize(k) == wanted).map(|(_, v)| v));
    let disabled: Vec<String> = entry
        .and_then(|e| e.get("disabledMcpjsonServers"))
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
        .unwrap_or_default();

    let mut out: Vec<McpServer> = Vec::new();
    let mut push = |name: String, source: McpSource| {
        if !out.iter().any(|s| s.name == name) {
            out.push(McpServer { name, source });
        }
    };
    for name in server_names(entry.and_then(|e| e.get("mcpServers"))) {
        push(name, McpSource::Local);
    }
    for name in server_names(mcp_json.and_then(|m| m.get("mcpServers"))) {
        if !disabled.contains(&name) {
            push(name, McpSource::Project);
        }
    }
    for name in server_names(claude_json.and_then(|c| c.get("mcpServers"))) {
        push(name, McpSource::User);
    }
    out
}

pub mod commands {
    use super::*;

    /// Serveurs MCP déclarés pour le projet `path` (lecture seule ; fichiers absents ou
    /// illisibles : liste vide).
    #[tauri::command]
    pub fn mcp_servers(path: String) -> Vec<McpServer> {
        if path.trim().is_empty() {
            return Vec::new();
        }
        let claude = claude_json_path().and_then(|p| read_json(&p));
        let mcp = read_json(&Path::new(path.trim()).join(".mcp.json"));
        servers(claude.as_ref(), mcp.as_ref(), path.trim())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn lists_user_local_and_project_servers() {
        let claude = json!({
            "mcpServers": { "github": {}, "shared": {} },
            "projects": {
                "C:/Work/Foo": {
                    "mcpServers": { "db": {} },
                    "disabledMcpjsonServers": ["refused"]
                },
                "C:/Work/Bar": { "mcpServers": { "other": {} } }
            }
        });
        let mcp = json!({ "mcpServers": { "playwright": {}, "refused": {}, "shared": {} } });
        let path = if cfg!(windows) { r"c:\work\foo\" } else { "C:/Work/Foo/" };
        let names: Vec<(String, McpSource)> =
            servers(Some(&claude), Some(&mcp), path).into_iter().map(|s| (s.name, s.source)).collect();
        assert_eq!(
            names,
            vec![
                ("db".into(), McpSource::Local),
                ("playwright".into(), McpSource::Project),
                ("shared".into(), McpSource::Project),
                ("github".into(), McpSource::User),
            ]
        );
    }

    #[test]
    fn tolerates_missing_or_odd_files() {
        assert!(servers(None, None, "C:/x").is_empty());
        let odd = json!({ "mcpServers": [1, 2], "projects": "?" });
        assert!(servers(Some(&odd), Some(&json!("x")), "C:/x").is_empty());
    }
}

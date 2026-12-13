//! Fil d'un sous-agent (conversation-vivante 06), en LECTURE SEULE, lu au dépliage de l'appel
//! `Task` / `Agent` qui l'a lancé.
//!
//! Deux rangements selon la version de Claude Code :
//! - dossier compagnon `<conversation>/subagents/agent-<agentId>.jsonl` (versions récentes),
//!   accompagné de `agent-<agentId>.meta.json` (`toolUseId` de l'appel, `agentType`,
//!   `finished`, absent des anciennes versions) ; le résultat de l'appel porte aussi
//!   `toolUseResult.agentId` ;
//! - lignes `isSidechain: true` dans le `.jsonl` principal (anciennes versions) : le fil part
//!   du message dont le texte est la consigne (`input.prompt`) de l'appel, puis suit
//!   `parentUuid` (plusieurs sous-agents peuvent s'entremêler).
//!
//! Lecture tolérante : rien de reconnu → `found: false` (« Fil du sous-agent indisponible »).

use crate::conversation::{parse_sidechain_line, preview_tool_results, Entry};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashSet;
use std::fs::File;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

/// Au-delà, seules les dernières entrées du fil sont envoyées (`head_skipped`).
pub const MAX_ENTRIES: usize = 400;

/// Fil d'un sous-agent, prêt pour l'interface.
#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Subagent {
    /// Le fil a été retrouvé.
    pub found: bool,
    /// Type d'agent (`general-purpose`, `Explore`…), s'il est connu.
    pub agent_type: Option<String>,
    /// Textes et actions du sous-agent (résultats d'outils en aperçu seulement).
    pub entries: Vec<Entry>,
    /// Le début du fil n'est pas envoyé (plus de [`MAX_ENTRIES`] entrées).
    pub head_skipped: bool,
    /// Le sous-agent a fini (plus besoin de relire le fil).
    pub finished: bool,
    /// Résultat final : rapport `SubagentHandback`, sinon dernier texte une fois fini.
    pub result: Option<String>,
}

/// Fil du sous-agent lancé par l'appel `tool_use_id` de la conversation `main` (son `.jsonl`).
pub fn read(main: &Path, tool_use_id: &str) -> Subagent {
    if tool_use_id.is_empty() {
        return Subagent::default();
    }
    let dir = main.with_extension("").join("subagents");
    if let Some((file, meta)) = companion_by_meta(main, tool_use_id) {
        // Sans `finished` (anciennes versions) : fini si le `.jsonl` principal l'annonce.
        let finished = meta.get("finished").and_then(Value::as_bool) == Some(true) || scan_main(main, tool_use_id).answered;
        let agent_type = meta.get("agentType").and_then(Value::as_str).map(str::to_string);
        return from_lines(read_lines(&file), agent_type, finished);
    }
    let info = scan_main(main, tool_use_id);
    if let Some(file) = info.agent_id.as_deref().filter(|id| valid_agent_id(id)).map(|id| dir.join(format!("agent-{id}.jsonl"))) {
        if file.is_file() {
            return from_lines(read_lines(&file), info.agent_type, info.answered);
        }
    }
    let lines = sidechain_thread(&info);
    if lines.is_empty() {
        return Subagent { agent_type: info.agent_type, ..Default::default() };
    }
    from_lines(lines, info.agent_type, info.answered)
}

/// Dossier compagnon : le `.meta.json` dont `toolUseId` est l'appel, avec son `.jsonl`.
fn companion_by_meta(main: &Path, tool_use_id: &str) -> Option<(PathBuf, Value)> {
    crate::usage::subagent_files(&main.with_extension("")).into_iter().find_map(|file| {
        let stem = file.file_stem()?.to_str()?;
        let meta_path = file.with_file_name(format!("{stem}.meta.json"));
        let meta: Value = serde_json::from_str(&std::fs::read_to_string(meta_path).ok()?).ok()?;
        (meta.get("toolUseId").and_then(Value::as_str) == Some(tool_use_id)).then_some((file, meta))
    })
}

/// Identifiant d'agent utilisable dans un nom de fichier.
fn valid_agent_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Lignes complètes d'un fichier, avec leur numéro.
fn read_lines(path: &Path) -> Vec<(u32, String)> {
    let Ok(file) = File::open(path) else { return Vec::new() };
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let (mut out, mut buf, mut n) = (Vec::new(), Vec::new(), 0u32);
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        if buf.last() != Some(&b'\n') {
            break; // ligne en cours d'écriture
        }
        if let Ok(text) = std::str::from_utf8(&buf) {
            out.push((n, text.to_string()));
        }
        n += 1;
    }
    out
}

/// Ce que le `.jsonl` principal dit de l'appel.
#[derive(Default)]
struct MainInfo {
    agent_type: Option<String>,
    prompt: Option<String>,
    agent_id: Option<String>,
    /// Le sous-agent a fini : résultat de l'appel écrit (premier plan) ou `<task-notification>`
    /// de fin reçue (arrière-plan).
    answered: bool,
    /// Lignes `isSidechain` du fichier principal (ancien format).
    sidechain: Vec<(u32, String, Value)>,
}

fn scan_main(main: &Path, tool_use_id: &str) -> MainInfo {
    let mut info = MainInfo::default();
    let notification = format!("<tool-use-id>{tool_use_id}</tool-use-id>");
    let mut notified = false;
    for (n, text) in read_lines(main) {
        let side = text.contains("\"isSidechain\":true") || text.contains("\"isSidechain\": true");
        if !side && !text.contains(tool_use_id) {
            continue;
        }
        // Fin (ou échec, arrêt) d'un sous-agent lancé en arrière-plan.
        if !side && text.contains("<task-notification>") && text.contains(&notification) {
            notified = true;
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(&text) else { continue };
        if side {
            info.sidechain.push((n, text, v));
            continue;
        }
        let blocks = v.pointer("/message/content").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
        for b in blocks {
            let s = |k: &str| b.get(k).and_then(Value::as_str);
            match s("type") {
                Some("tool_use") if s("id") == Some(tool_use_id) => {
                    let input = b.get("input");
                    let field = |k: &str| input.and_then(|i| i.get(k)).and_then(Value::as_str).map(str::to_string);
                    info.agent_type = field("subagent_type");
                    info.prompt = field("prompt");
                }
                Some("tool_result") if s("tool_use_id") == Some(tool_use_id) => {
                    let r = v.get("toolUseResult");
                    info.agent_id = r.and_then(|r| r.get("agentId")).and_then(Value::as_str).map(str::to_string);
                    let launched = r.and_then(|r| r.get("status")).and_then(Value::as_str) == Some("async_launched");
                    info.answered = !launched;
                }
                _ => {}
            }
        }
    }
    info.answered |= notified;
    info
}

/// Texte d'un message de l'utilisateur (chaîne ou blocs `text`).
fn user_text(v: &Value) -> String {
    match v.pointer("/message/content") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(blocks)) => {
            blocks.iter().filter_map(|b| b.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join("\n")
        }
        _ => String::new(),
    }
}

/// Ancien format : lignes du fil, dans le `.jsonl` principal. Par `agentId` s'il est écrit sur
/// les lignes, sinon à partir du message qui porte la consigne, en suivant `parentUuid`.
fn sidechain_thread(info: &MainInfo) -> Vec<(u32, String)> {
    let str_at = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
    if let Some(id) = &info.agent_id {
        let lines: Vec<_> =
            info.sidechain.iter().filter(|(_, _, v)| str_at(v, "agentId").as_deref() == Some(id)).map(|(n, t, _)| (*n, t.clone())).collect();
        if !lines.is_empty() {
            return lines;
        }
    }
    let Some(prompt) = info.prompt.as_deref().map(str::trim).filter(|p| !p.is_empty()) else { return Vec::new() };
    let Some(root) = info
        .sidechain
        .iter()
        .position(|(_, _, v)| str_at(v, "type").as_deref() == Some("user") && user_text(v).trim() == prompt)
    else {
        return Vec::new();
    };
    let mut uuids = HashSet::new();
    let mut out = Vec::new();
    for (i, (n, text, v)) in info.sidechain.iter().enumerate().skip(root) {
        let parent = str_at(v, "parentUuid");
        if i == root || parent.is_some_and(|p| uuids.contains(&p)) {
            uuids.extend(str_at(v, "uuid"));
            out.push((*n, text.clone()));
        }
    }
    out
}

/// Entrées du fil, résultat final et coupe.
fn from_lines(lines: Vec<(u32, String)>, agent_type: Option<String>, finished: bool) -> Subagent {
    let mut entries = Vec::new();
    for (n, text) in &lines {
        parse_sidechain_line(text, *n, &mut entries);
    }
    // Rapport final (`SubagentHandback`) : montré comme résultat, pas comme action.
    let mut result = None;
    if let Some(i) = entries.iter().rposition(|e| matches!(e, Entry::Tool { name, .. } if name == "SubagentHandback")) {
        let Entry::Tool { id, title, .. } = entries.remove(i) else { unreachable!() };
        entries.retain(|e| !matches!(e, Entry::ToolResult { tool_use_id, .. } if *tool_use_id == id));
        result = Some(title);
    }
    let finished = finished || result.is_some();
    if result.is_none() && finished {
        if let Some(i) = entries.iter().rposition(|e| matches!(e, Entry::Assistant { .. })) {
            if let Entry::Assistant { text, .. } = entries.remove(i) {
                result = Some(text);
            }
        }
    }
    let head_skipped = entries.len() > MAX_ENTRIES;
    if head_skipped {
        entries.drain(..entries.len() - MAX_ENTRIES);
    }
    preview_tool_results(&mut entries);
    Subagent { found: true, agent_type, entries, head_skipped, finished, result }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, lines: &[&str]) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, lines.iter().map(|l| format!("{l}\n")).collect::<String>()).unwrap();
    }

    // Formes relevées dans de vrais fichiers de Claude Code (contenu inventé).
    const MAIN_CALL: &str = r#"{"type":"assistant","isSidechain":false,"message":{"id":"m1","role":"assistant","content":[{"type":"tool_use","id":"toolu_A","name":"Agent","input":{"description":"Chercher le menu","prompt":"Trouve le menu","subagent_type":"Explore"}}]},"uuid":"a1"}"#;
    const MAIN_ASYNC_RESULT: &str = r#"{"type":"user","isSidechain":false,"message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_A","content":[{"type":"text","text":"Async agent launched successfully."}]}]},"uuid":"u2","toolUseResult":{"isAsync":true,"status":"async_launched","agentId":"a1b2c3","description":"Chercher le menu"}}"#;
    const SUB: [&str; 6] = [
        r#"{"parentUuid":null,"isSidechain":true,"agentId":"a1b2c3","type":"user","message":{"role":"user","content":"Trouve le menu"},"uuid":"s1"}"#,
        r#"{"parentUuid":"s1","isSidechain":true,"agentId":"a1b2c3","type":"assistant","message":{"id":"sm1","role":"assistant","content":[{"type":"text","text":"Je cherche."},{"type":"tool_use","id":"toolu_S1","name":"Grep","input":{"pattern":"menu"}}]},"uuid":"s2"}"#,
        r#"{"parentUuid":"s2","isSidechain":true,"agentId":"a1b2c3","type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_S1","content":"src/menu.js"}]},"uuid":"s3"}"#,
        r#"{"type":"api-request","isSidechain":true,"agentId":"a1b2c3","request":{"role":"user"}}"#,
        r#"{"parentUuid":"s3","isSidechain":true,"agentId":"a1b2c3","type":"assistant","message":{"id":"sm2","role":"assistant","content":[{"type":"tool_use","id":"toolu_S2","name":"SubagentHandback","input":{"message":"Le menu est dans src/menu.js"}}]},"uuid":"s4"}"#,
        r#"{"parentUuid":"s4","isSidechain":true,"agentId":"a1b2c3","type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_S2","content":"ok"}]},"uuid":"s5"}"#,
    ];

    fn kinds(s: &Subagent) -> Vec<String> {
        s.entries
            .iter()
            .map(|e| match e {
                Entry::User { text, .. } => format!("user:{text}"),
                Entry::Assistant { text, .. } => format!("text:{text}"),
                Entry::Tool { name, title, .. } => format!("tool:{name}:{title}"),
                Entry::ToolResult { text, .. } => format!("result:{text}"),
                other => format!("{other:?}"),
            })
            .collect()
    }

    #[test]
    fn companion_folder_with_meta() {
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("p").join("s1.jsonl");
        write(&main, &[MAIN_CALL, MAIN_ASYNC_RESULT]);
        let subs = dir.path().join("p").join("s1").join("subagents");
        write(&subs.join("agent-a1b2c3.jsonl"), &SUB);
        std::fs::write(subs.join("agent-a1b2c3.meta.json"), r#"{"agentType":"Explore","toolUseId":"toolu_A","finished":true}"#).unwrap();
        // Un autre sous-agent de la même conversation n'est pas pris.
        write(&subs.join("agent-zzz.jsonl"), &[SUB[0]]);
        std::fs::write(subs.join("agent-zzz.meta.json"), r#"{"agentType":"Plan","toolUseId":"toolu_B"}"#).unwrap();

        let s = read(&main, "toolu_A");
        assert!(s.found && s.finished && !s.head_skipped);
        assert_eq!(s.agent_type.as_deref(), Some("Explore"));
        assert_eq!(s.result.as_deref(), Some("Le menu est dans src/menu.js"));
        assert_eq!(kinds(&s), ["user:Trouve le menu", "text:Je cherche.", "tool:Grep:menu", "result:src/menu.js"]);

        // Sans .meta.json : retrouvé par `toolUseResult.agentId` ; type lu dans l'appel.
        std::fs::remove_file(subs.join("agent-a1b2c3.meta.json")).unwrap();
        let s = read(&main, "toolu_A");
        assert!(s.found && s.finished);
        assert_eq!(s.agent_type.as_deref(), Some("Explore"));
        assert_eq!(s.entries.len(), 4);
    }

    #[test]
    fn companion_still_running_has_no_result() {
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("s1.jsonl");
        write(&main, &[MAIN_CALL, MAIN_ASYNC_RESULT]);
        let subs = dir.path().join("s1").join("subagents");
        write(&subs.join("agent-a1b2c3.jsonl"), &SUB[..3]);
        std::fs::write(subs.join("agent-a1b2c3.meta.json"), r#"{"agentType":"Explore","toolUseId":"toolu_A"}"#).unwrap();
        let s = read(&main, "toolu_A");
        assert!(s.found && !s.finished);
        assert_eq!(s.result, None);
        assert_eq!(kinds(&s)[1], "text:Je cherche.");
    }

    #[test]
    fn background_agent_finished_by_notification() {
        // `.meta.json` sans `finished` (ou absent) : la notification de fin du `.jsonl` principal compte.
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("s1.jsonl");
        let note = r#"{"type":"user","message":{"role":"user","content":"<task-notification>\n<task-id>a1b2c3</task-id>\n<tool-use-id>toolu_A</tool-use-id>\n<status>completed</status>\n</task-notification>"},"uuid":"u3"}"#;
        write(&main, &[MAIN_CALL, MAIN_ASYNC_RESULT, note]);
        let subs = dir.path().join("s1").join("subagents");
        write(&subs.join("agent-a1b2c3.jsonl"), &SUB[..3]);
        assert!(read(&main, "toolu_A").finished);
        std::fs::write(subs.join("agent-a1b2c3.meta.json"), r#"{"agentType":"Explore","toolUseId":"toolu_A"}"#).unwrap();
        assert!(read(&main, "toolu_A").finished);
        write(&main, &[MAIN_CALL, MAIN_ASYNC_RESULT]);
        assert!(!read(&main, "toolu_A").finished);
    }

    #[test]
    fn sidechain_lines_in_the_main_file() {
        // Ancien format : deux sous-agents entremêlés, sans agentId, rattachés par la consigne.
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("s1.jsonl");
        let call = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_T","name":"Task","input":{"description":"Lister","prompt":"Liste les tests","subagent_type":"general-purpose"}},{"type":"tool_use","id":"toolu_U","name":"Task","input":{"description":"Autre","prompt":"Autre chose"}}]},"uuid":"a1"}"#;
        let lines = [
            call,
            r#"{"parentUuid":null,"isSidechain":true,"type":"user","message":{"role":"user","content":"Liste les tests"},"uuid":"t1"}"#,
            r#"{"parentUuid":null,"isSidechain":true,"type":"user","message":{"role":"user","content":"Autre chose"},"uuid":"o1"}"#,
            r#"{"parentUuid":"t1","isSidechain":true,"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_T1","name":"Glob","input":{"pattern":"**/*.test.ts"}}]},"uuid":"t2"}"#,
            r#"{"parentUuid":"o1","isSidechain":true,"type":"assistant","message":{"content":[{"type":"text","text":"Pas moi"}]},"uuid":"o2"}"#,
            r#"{"parentUuid":"t2","isSidechain":true,"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_T1","content":"a.test.ts"}]},"uuid":"t3"}"#,
            r#"{"parentUuid":"t3","isSidechain":true,"type":"assistant","message":{"content":[{"type":"text","text":"Un seul test : a.test.ts"}]},"uuid":"t4"}"#,
        ];
        write(&main, &lines);
        // Pas encore de résultat : le sous-agent tourne, pas de résultat final.
        let s = read(&main, "toolu_T");
        assert!(s.found && !s.finished);
        assert_eq!(s.agent_type.as_deref(), Some("general-purpose"));
        assert_eq!(kinds(&s), ["user:Liste les tests", "tool:Glob:**/*.test.ts", "result:a.test.ts", "text:Un seul test : a.test.ts"]);
        assert_eq!(s.entries[0], Entry::User { line: 1, uuid: Some("t1".into()), text: "Liste les tests".into(), command: false });

        let mut done = lines.to_vec();
        done.push(r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"toolu_T","content":[{"type":"text","text":"Un seul test : a.test.ts"}]}]},"uuid":"u9","toolUseResult":{"status":"completed"}}"#);
        write(&main, &done);
        let s = read(&main, "toolu_T");
        assert!(s.finished);
        assert_eq!(s.result.as_deref(), Some("Un seul test : a.test.ts"));
        assert_eq!(s.entries.len(), 3);
    }

    /// Relit les sous-agents des vraies conversations de la machine (chiffres seulement) :
    /// `cargo test real_subagents -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_subagents() {
        let root = dirs::home_dir().unwrap().join(".claude").join("projects");
        for project in std::fs::read_dir(root).unwrap().flatten() {
            for f in std::fs::read_dir(project.path()).into_iter().flatten().flatten() {
                let main = f.path();
                if main.extension().is_none_or(|x| x != "jsonl") {
                    continue;
                }
                let text = std::fs::read_to_string(&main).unwrap_or_default();
                for line in text.lines().filter(|l| l.contains("\"name\":\"Agent\"") || l.contains("\"name\":\"Task\"")) {
                    let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
                    for b in v.pointer("/message/content").and_then(Value::as_array).into_iter().flatten() {
                        let Some(id) = b.get("id").and_then(Value::as_str) else { continue };
                        if !matches!(b.get("name").and_then(Value::as_str), Some("Agent" | "Task")) {
                            continue;
                        }
                        let start = std::time::Instant::now();
                        let s = read(&main, id);
                        println!(
                            "{id} found={} type={:?} entrées={} fini={} résultat={} ({} ms)",
                            s.found,
                            s.agent_type,
                            s.entries.len(),
                            s.finished,
                            s.result.as_ref().map_or(0, |r| r.chars().count()),
                            start.elapsed().as_millis()
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn missing_thread_is_not_found() {
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("s1.jsonl");
        write(&main, &[MAIN_CALL]);
        let s = read(&main, "toolu_A");
        assert!(!s.found);
        assert_eq!(s.agent_type.as_deref(), Some("Explore"));
        assert!(!read(&dir.path().join("absent.jsonl"), "toolu_A").found);
        assert!(!read(&main, "").found);
        assert!(!valid_agent_id("../x"));
    }

    #[test]
    fn long_thread_keeps_the_end() {
        let dir = tempfile::tempdir().unwrap();
        let main = dir.path().join("s1.jsonl");
        write(&main, &[MAIN_CALL]);
        let subs = dir.path().join("s1").join("subagents");
        let lines: Vec<String> = (0..MAX_ENTRIES + 10)
            .map(|i| format!(r#"{{"isSidechain":true,"type":"assistant","message":{{"content":[{{"type":"text","text":"t{i}"}}]}},"uuid":"x{i}"}}"#))
            .collect();
        write(&subs.join("agent-a.jsonl"), &lines.iter().map(String::as_str).collect::<Vec<_>>());
        std::fs::write(subs.join("agent-a.meta.json"), r#"{"toolUseId":"toolu_A"}"#).unwrap();
        let s = read(&main, "toolu_A");
        assert!(s.head_skipped);
        assert_eq!(s.entries.len(), MAX_ENTRIES);
        assert_eq!(kinds(&s).last().unwrap(), &format!("text:t{}", MAX_ENTRIES + 9));
    }
}

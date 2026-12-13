//! Tableau de bord d'usage : jetons consommés par jour, conversation et modèle, en LECTURE SEULE.
//!
//! Chaque réponse de l'assistant porte sa consommation dans `message.usage` : entrée, cache
//! écrit, cache lu, sortie. Une réponse est découpée en plusieurs lignes qui partagent le même
//! `message.id` (et la même consommation) : elle n'est comptée qu'une fois, y compris quand une
//! conversation reprise recopie des réponses dans un autre fichier. Les sous-agents sont lus
//! dans `<conversation>/subagents/*.jsonl` (et dans les lignes `isSidechain` des anciens
//! fichiers) ; ils sont comptés avec leur conversation et distingués.
//!
//! Seuls les fichiers modifiés depuis le début de la période sont lus, en parallèle. Les
//! réponses lues sont gardées en mémoire par fichier, avec sa date de modification et sa
//! taille (comme le cache du scanner) : un fichier inchangé n'est pas relu.

use crate::config::ArchiveEntry;
use crate::messages::iso_ms;
use crate::scanner::{parallel_map, ProjectInfo};
use crate::sessions::{file_stamp, is_interesting, AssistantMessage, RawLine};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// Jetons d'une ou plusieurs réponses.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tokens {
    pub input: u64,
    pub cache_write: u64,
    pub cache_read: u64,
    pub output: u64,
}

impl Tokens {
    fn add(&mut self, o: &Tokens) {
        self.input += o.input;
        self.cache_write += o.cache_write;
        self.cache_read += o.cache_read;
        self.output += o.output;
    }
}

/// Une réponse du modèle lue dans un fichier.
#[derive(Debug, Clone)]
struct Reply {
    id: Option<String>,
    at_ms: u64,
    model: String,
    subagent: bool,
    tokens: Tokens,
}

/// Lit les réponses d'un fichier `.jsonl` (une seule par `message.id`). `subagent` : fichier
/// d'un sous-agent (toutes ses réponses le sont).
fn read_replies(path: &Path, subagent: bool) -> Vec<Reply> {
    let Ok(file) = File::open(path) else { return Vec::new() };
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let mut out: Vec<Reply> = Vec::new();
    let mut by_id: HashMap<String, usize> = HashMap::new();
    let mut buf: Vec<u8> = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {}
        }
        let Ok(line) = std::str::from_utf8(&buf) else { continue };
        let line = line.trim();
        if line.is_empty() || !line.contains("\"usage\"") || !is_interesting(line) {
            continue;
        }
        let Ok(raw) = serde_json::from_str::<RawLine>(line) else { continue };
        if raw.kind.as_deref() != Some("assistant") {
            continue;
        }
        let Some(at_ms) = raw.timestamp.as_deref().and_then(iso_ms) else { continue };
        let Some(msg) = raw.message.as_deref().and_then(|m| serde_json::from_str::<AssistantMessage>(m.get()).ok()) else {
            continue;
        };
        if !msg.is_model_reply() {
            continue;
        }
        let Some(u) = msg.usage.as_ref() else { continue };
        let tokens = Tokens {
            input: u.input_tokens.unwrap_or(0),
            cache_write: u.cache_creation_input_tokens.unwrap_or(0),
            cache_read: u.cache_read_input_tokens.unwrap_or(0),
            output: u.output_tokens.unwrap_or(0),
        };
        let reply = Reply {
            id: msg.id.clone(),
            at_ms,
            model: msg.model.clone().unwrap_or_default(),
            subagent: subagent || raw.is_sidechain == Some(true),
            tokens,
        };
        // Lignes d'une même réponse : la dernière (la plus complète) remplace les précédentes.
        match msg.id.as_ref().and_then(|id| by_id.get(id)) {
            Some(&i) => out[i] = Reply { at_ms: out[i].at_ms, ..reply },
            None => {
                if let Some(id) = &msg.id {
                    by_id.insert(id.clone(), out.len());
                }
                out.push(reply);
            }
        }
    }
    out
}

/// Un fichier à lire pour le rapport.
#[derive(Debug, Clone)]
struct UsageFile {
    path: PathBuf,
    session_id: String,
    /// Clé de stockage (dossier de `~/.claude/projects`), à défaut d'en savoir plus.
    storage_key: String,
    subagent: bool,
    archived: bool,
    mtime: u64,
    size: u64,
}

/// Sous-agents d'une conversation : `<dossier de la conversation>/subagents/*.jsonl`.
pub fn subagent_files(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(dir.join("subagents")) else { return Vec::new() };
    entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x == "jsonl"))
        .collect()
}

/// Fichiers de conversations (et de leurs sous-agents), archives comprises, modifiés depuis `from_ms`.
fn list_files(root: &Path, archives: &[ArchiveEntry], from_ms: u64) -> Vec<UsageFile> {
    let mut out = Vec::new();
    let mut push = |path: PathBuf, session_id: &str, storage_key: &str, subagent: bool, archived: bool| {
        if let Some((mtime, size)) = file_stamp(&path).filter(|(m, _)| *m >= from_ms) {
            out.push(UsageFile { path, session_id: session_id.into(), storage_key: storage_key.into(), subagent, archived, mtime, size });
        }
    };
    if let Ok(dirs) = fs::read_dir(root) {
        for dir in dirs.flatten().filter(|d| d.file_type().is_ok_and(|t| t.is_dir())) {
            let key = dir.file_name().to_string_lossy().to_string();
            let Ok(entries) = fs::read_dir(dir.path()) else { continue };
            for e in entries.flatten() {
                let p = e.path();
                let Ok(t) = e.file_type() else { continue };
                if t.is_file() && p.extension().is_some_and(|x| x == "jsonl") {
                    let id = p.file_stem().unwrap_or_default().to_string_lossy().to_string();
                    push(p, &id, &key, false, false);
                } else if t.is_dir() {
                    let id = e.file_name().to_string_lossy().to_string();
                    for sub in subagent_files(&p) {
                        push(sub, &id, &key, true, false);
                    }
                }
            }
        }
    }
    for a in archives.iter().filter(|a| !a.archived_file.is_empty()) {
        push(PathBuf::from(&a.archived_file), &a.session_id, &a.project_key, false, true);
        if let Some(dir) = a.archived_dir.as_deref().filter(|d| !d.is_empty()) {
            for sub in subagent_files(Path::new(dir)) {
                push(sub, &a.session_id, &a.project_key, true, true);
            }
        }
    }
    out
}

// ---------------------------------------------------------------------------
// Rapport envoyé à l'interface
// ---------------------------------------------------------------------------

/// Jetons d'un jour : `tokens` comprend les sous-agents, `subagents` en est la part.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayUsage {
    pub tokens: Tokens,
    pub subagents: Tokens,
}

/// Jetons d'un modèle (sous-agents compris).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelUsage {
    pub model: String,
    pub tokens: Tokens,
}

/// Jetons d'une conversation sur la période.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationUsage {
    pub session_id: String,
    /// Projet affiché (le parent pour une conversation de worktree).
    pub project_key: String,
    pub project_path: Option<String>,
    pub title: String,
    pub archived: bool,
    /// Total, sous-agents compris.
    pub tokens: Tokens,
    /// Part des sous-agents.
    pub subagents: Tokens,
    /// Détail par modèle (sous-agents compris), pour l'équivalent au tarif de l'API.
    pub models: Vec<ModelUsage>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UsageReport {
    /// Un par jour demandé (`day_starts`), dans le même ordre.
    pub days: Vec<DayUsage>,
    /// Conversations, de la plus consommatrice (entrée + cache écrit + cache lu + sortie) à la moins.
    pub conversations: Vec<ConversationUsage>,
    /// Fichiers relus (absents du cache ou modifiés).
    pub files_read: u32,
    pub elapsed_ms: u64,
}

/// Ce que l'interface sait d'une conversation : projet affiché, chemin, titre.
#[derive(Debug, Clone, Default)]
pub struct Known {
    pub project_key: String,
    pub project_path: Option<String>,
    pub title: String,
}

/// Conversations connues : celles du scan (rangées sous leur projet affiché), puis les archives.
pub fn known_sessions(projects: &[ProjectInfo], archives: &[ArchiveEntry]) -> HashMap<String, Known> {
    let mut out = HashMap::new();
    for p in projects {
        for s in &p.sessions {
            out.insert(s.id.clone(), Known { project_key: p.key.clone(), project_path: p.path.clone(), title: s.title.clone() });
        }
    }
    for a in archives {
        out.entry(a.session_id.clone()).or_insert_with(|| Known {
            project_key: a.project_key.clone(),
            project_path: a.project_path.clone(),
            title: a.title.clone(),
        });
    }
    out
}

/// Additionne les réponses de la période `[day_starts[0], to_ms[`, rangées dans le jour dont
/// elles suivent le début. Les fichiers sont pris du plus ancien au plus récent : une réponse
/// recopiée ailleurs reste comptée dans l'original.
fn build(files: &[(UsageFile, Arc<Vec<Reply>>)], known: &HashMap<String, Known>, day_starts: &[u64], to_ms: u64) -> UsageReport {
    let Some(&from_ms) = day_starts.first() else { return UsageReport::default() };
    let mut order: Vec<usize> = (0..files.len()).collect();
    order.sort_by_key(|&i| (files[i].0.mtime, files[i].0.path.clone()));

    let mut seen: HashSet<&str> = HashSet::new();
    let mut days = vec![DayUsage::default(); day_starts.len()];
    struct Conv {
        file: usize,
        tokens: Tokens,
        subagents: Tokens,
        models: BTreeMap<String, Tokens>,
    }
    let mut convs: HashMap<&str, Conv> = HashMap::new();
    for i in order {
        let (f, replies) = &files[i];
        for r in replies.iter() {
            if r.at_ms < from_ms || r.at_ms >= to_ms {
                continue;
            }
            if let Some(id) = r.id.as_deref() {
                if !seen.insert(id) {
                    continue;
                }
            }
            // `at_ms >= day_starts[0]` : au moins un début de jour le précède.
            let day = &mut days[day_starts.partition_point(|&s| s <= r.at_ms) - 1];
            day.tokens.add(&r.tokens);
            let c = convs.entry(f.session_id.as_str()).or_insert_with(|| Conv {
                file: i,
                tokens: Tokens::default(),
                subagents: Tokens::default(),
                models: BTreeMap::new(),
            });
            // Le fichier principal (pas celui d'un sous-agent) dit si la conversation est archivée.
            if !f.subagent && files[c.file].0.subagent {
                c.file = i;
            }
            c.tokens.add(&r.tokens);
            c.models.entry(r.model.clone()).or_default().add(&r.tokens);
            if r.subagent {
                day.subagents.add(&r.tokens);
                c.subagents.add(&r.tokens);
            }
        }
    }

    let mut conversations: Vec<ConversationUsage> = convs
        .into_iter()
        .map(|(id, c)| {
            let f = &files[c.file].0;
            let k = known.get(id).cloned().unwrap_or_else(|| Known {
                project_key: f.storage_key.clone(),
                project_path: None,
                title: format!("Session {}", id.chars().take(8).collect::<String>()),
            });
            ConversationUsage {
                session_id: id.to_string(),
                project_key: k.project_key,
                project_path: k.project_path,
                title: k.title,
                archived: f.archived,
                tokens: c.tokens,
                subagents: c.subagents,
                models: c.models.into_iter().map(|(model, tokens)| ModelUsage { model, tokens }).collect(),
            }
        })
        .collect();
    let weight = |t: &Tokens| t.input + t.cache_write + t.cache_read + t.output;
    conversations.sort_by(|a, b| weight(&b.tokens).cmp(&weight(&a.tokens)).then_with(|| a.session_id.cmp(&b.session_id)));

    UsageReport {
        days,
        conversations,
        files_read: 0,
        elapsed_ms: 0,
    }
}

/// Réponses déjà lues, par fichier (en mémoire seulement).
#[derive(Default)]
pub struct UsageCache {
    files: Mutex<HashMap<PathBuf, (u64, u64, Arc<Vec<Reply>>)>>,
}

impl UsageCache {
    /// Rapport de la période `[day_starts[0], to_ms[` ; `day_starts` : début (ms) de chaque jour
    /// local, croissants. Les donner un par un suit les changements d'heure.
    pub fn report(&self, root: &Path, archives: &[ArchiveEntry], known: &HashMap<String, Known>, day_starts: &[u64], to_ms: u64) -> UsageReport {
        let started = std::time::Instant::now();
        let Some(&from_ms) = day_starts.first() else { return UsageReport::default() };
        let files = list_files(root, archives, from_ms);
        let mut loaded: Vec<Option<Arc<Vec<Reply>>>> = vec![None; files.len()];
        let mut todo: Vec<usize> = Vec::new();
        {
            let cache = self.files.lock().unwrap();
            for (i, f) in files.iter().enumerate() {
                match cache.get(&f.path).filter(|(m, s, _)| *m == f.mtime && *s == f.size) {
                    Some((_, _, r)) => loaded[i] = Some(r.clone()),
                    None => todo.push(i),
                }
            }
        }
        let fresh = parallel_map(todo.len(), |n| {
            let f = &files[todo[n]];
            Arc::new(read_replies(&f.path, f.subagent))
        });
        {
            let mut cache = self.files.lock().unwrap();
            for (n, replies) in fresh {
                let i = todo[n];
                cache.insert(files[i].path.clone(), (files[i].mtime, files[i].size, replies.clone()));
                loaded[i] = Some(replies);
            }
        }
        let pairs: Vec<(UsageFile, Arc<Vec<Reply>>)> =
            files.into_iter().zip(loaded).map(|(f, r)| (f, r.unwrap_or_default())).collect();
        let mut report = build(&pairs, known, day_starts, to_ms);
        report.files_read = todo.len() as u32;
        report.elapsed_ms = started.elapsed().as_millis() as u64;
        report
    }
}

// ---------------------------------------------------------------------------
// Coût d'une conversation depuis une date (coût d'une review)
// ---------------------------------------------------------------------------

/// Somme des réponses à partir de `from_ms` (comprise), une seule fois par `message.id`.
fn sum_since<'a>(replies: impl IntoIterator<Item = &'a Reply>, from_ms: u64) -> Tokens {
    let mut seen: HashSet<&str> = HashSet::new();
    let mut total = Tokens::default();
    for r in replies {
        if r.at_ms < from_ms || r.id.as_deref().is_some_and(|id| !seen.insert(id)) {
            continue;
        }
        total.add(&r.tokens);
    }
    total
}

impl UsageCache {
    /// Réponses d'un fichier, relues seulement s'il a changé (date de modification et taille).
    fn replies(&self, path: &Path, subagent: bool) -> Arc<Vec<Reply>> {
        let Some((mtime, size)) = file_stamp(path) else { return Arc::default() };
        if let Some((_, _, r)) = self.files.lock().unwrap().get(path).filter(|(m, s, _)| *m == mtime && *s == size) {
            return r.clone();
        }
        let replies = Arc::new(read_replies(path, subagent));
        self.files.lock().unwrap().insert(path.to_path_buf(), (mtime, size, replies.clone()));
        replies
    }

    /// Jetons consommés par une conversation (`<id>.jsonl`) et ses sous-agents
    /// (`<id>/subagents/*.jsonl`) depuis `from_ms` : somme des `usage` des réponses écrites
    /// après cette date.
    pub fn tokens_since(&self, jsonl: &Path, from_ms: u64) -> Tokens {
        let mut files = vec![self.replies(jsonl, false)];
        for sub in subagent_files(&jsonl.with_extension("")) {
            files.push(self.replies(&sub, true));
        }
        sum_since(files.iter().flat_map(|f| f.iter()), from_ms)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn write(path: &Path, lines: &[String]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let mut f = File::create(path).unwrap();
        for l in lines {
            writeln!(f, "{l}").unwrap();
        }
    }

    fn reply(id: &str, ts: &str, model: &str, sidechain: bool, (i, w, r, o): (u64, u64, u64, u64)) -> String {
        format!(
            r#"{{"type":"assistant","isSidechain":{sidechain},"timestamp":"{ts}","message":{{"id":"{id}","model":"{model}","usage":{{"input_tokens":{i},"cache_creation_input_tokens":{w},"cache_read_input_tokens":{r},"output_tokens":{o}}}}}}}"#
        )
    }

    const OPUS: &str = "claude-opus-5-5";
    const HAIKU: &str = "claude-haiku-5-5";
    // 2026-12-01T00:00:00Z et 2026-12-08T00:00:00Z.
    const FROM: u64 = 1_796_083_200_000;
    const TO: u64 = FROM + 7 * 86_400_000;

    /// Débuts de `n` jours de 24 h à partir de `from`.
    fn starts(from: u64, n: u64) -> Vec<u64> {
        (0..n).map(|i| from + i * 86_400_000).collect()
    }

    fn t(i: u64, w: u64, r: u64, o: u64) -> Tokens {
        Tokens { input: i, cache_write: w, cache_read: r, output: o }
    }

    /// Parcourt les vraies données de la machine : `cargo test real_usage -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn real_usage() {
        let root = dirs::home_dir().unwrap().join(".claude").join("projects");
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis() as u64;
        let cache = UsageCache::default();
        let days = starts(now - 30 * 86_400_000, 31);
        let r = cache.report(&root, &[], &HashMap::new(), &days, now + 1);
        println!("{} fichiers lus en {} ms, {} conversations", r.files_read, r.elapsed_ms, r.conversations.len());
        let again = cache.report(&root, &[], &HashMap::new(), &days, now + 1);
        println!("avec cache : {} fichiers relus en {} ms", again.files_read, again.elapsed_ms);
        for (i, d) in r.days.iter().enumerate() {
            println!("  J-{} {:?} (sous-agents {:?})", 30 - i, d.tokens, d.subagents);
        }
    }

    #[test]
    fn days_follow_the_given_starts() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("projects");
        // Paris, 29 mars 2026 (passage à l'heure d'été) : jour de 23 h, de 2026-03-28T23:00Z à
        // 2026-03-29T22:00Z ; le jour suivant commence à 22 h UTC.
        let d29 = iso_ms("2026-03-28T23:00:00Z").unwrap();
        let d30 = iso_ms("2026-03-29T22:00:00Z").unwrap();
        let d31 = iso_ms("2026-03-30T22:00:00Z").unwrap();
        write(
            &root.join("C--p").join("s.jsonl"),
            &[
                reply("a", "2026-03-28T23:30:00Z", OPUS, false, (1, 0, 0, 0)),
                // 0 h 30 le 30 mars à Paris : un décalage fixe d'une heure le rangerait le 29.
                reply("b", "2026-03-29T22:30:00Z", OPUS, false, (0, 0, 0, 1)),
                reply("c", "2026-03-31T10:00:00Z", OPUS, false, (0, 1, 0, 0)),
            ],
        );
        let r = UsageCache::default().report(&root, &[], &HashMap::new(), &[d29, d30, d31], d31 + 86_400_000);
        assert_eq!(r.days.iter().map(|d| d.tokens).collect::<Vec<_>>(), vec![t(1, 0, 0, 0), t(0, 0, 0, 1), t(0, 1, 0, 0)]);
        assert!(UsageCache::default().report(&root, &[], &HashMap::new(), &[], u64::MAX).days.is_empty());
    }

    #[test]
    fn dedups_by_message_id_counts_subagents_and_keeps_the_period() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("projects");
        let proj = root.join("C--p");
        write(
            &proj.join("s1.jsonl"),
            &[
                r#"{"type":"user","timestamp":"2026-12-02T10:00:00Z","message":{"content":"x"}}"#.to_string(),
                // Une réponse sur deux lignes (même id) : comptée une fois.
                reply("m1", "2026-12-02T10:00:01Z", OPUS, false, (3, 1000, 0, 10)),
                reply("m1", "2026-12-02T10:00:02Z", OPUS, false, (3, 1000, 0, 10)),
                reply("m2", "2026-12-03T10:00:00Z", OPUS, false, (1, 50, 1000, 20)),
                // Ancien format : sous-agent dans le fichier principal.
                reply("a0", "2026-12-03T10:00:05Z", HAIKU, true, (5, 0, 0, 5)),
                // Avant la période : ignorée.
                reply("old", "2026-11-20T10:00:00Z", OPUS, false, (9, 9, 9, 9)),
                // Message fabriqué par Claude Code : ignoré.
                r#"{"type":"assistant","timestamp":"2026-12-03T11:00:00Z","message":{"id":"x","model":"<synthetic>","usage":{"input_tokens":0,"output_tokens":0}}}"#.to_string(),
            ],
        );
        // Sous-agent dans son propre fichier.
        write(&proj.join("s1").join("subagents").join("agent-a.jsonl"), &[reply("a1", "2026-12-03T10:00:10Z", HAIKU, true, (2, 100, 0, 7))]);
        // Conversation reprise qui recopie m2 : déjà comptée dans s1.
        write(&proj.join("s2.jsonl"), &[reply("m2", "2026-12-03T10:00:00Z", OPUS, false, (1, 50, 1000, 20)), reply("m3", "2026-12-04T09:00:00Z", OPUS, false, (0, 0, 500, 1))]);
        // s2 est plus récent que s1 : s1 garde m2.
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(60);
        File::options().write(true).open(proj.join("s2.jsonl")).unwrap().set_modified(later).unwrap();

        let cache = UsageCache::default();
        let known = HashMap::from([("s1".to_string(), Known { project_key: "C--p".into(), project_path: Some("C:/p".into()), title: "Un".into() })]);
        let r = cache.report(&root, &[], &known, &starts(FROM, 7), TO);
        assert_eq!(r.files_read, 3);

        let s1 = r.conversations.iter().find(|c| c.session_id == "s1").unwrap();
        assert_eq!(s1.title, "Un");
        assert_eq!(s1.tokens, t(3 + 1 + 5 + 2, 1000 + 50 + 100, 1000, 10 + 20 + 5 + 7));
        assert_eq!(s1.subagents, t(7, 100, 0, 12));
        assert_eq!(s1.models.iter().map(|m| m.model.as_str()).collect::<Vec<_>>(), vec![HAIKU, OPUS]);
        let s2 = r.conversations.iter().find(|c| c.session_id == "s2").unwrap();
        assert_eq!(s2.tokens, t(0, 0, 500, 1));
        assert_eq!(s2.title, "Session s2");
        assert_eq!(r.conversations[0].session_id, "s1", "la plus consommatrice d'abord");

        assert_eq!(r.days.len(), 7, "un par jour demandé, même vide");
        assert_eq!(r.days[0].tokens, Tokens::default());
        assert_eq!(r.days[1].tokens, t(3, 1000, 0, 10));
        assert_eq!(r.days[2].subagents, t(7, 100, 0, 12));
        assert_eq!(r.days[3].tokens, t(0, 0, 500, 1));

        // Période plus courte : seulement le 4 décembre.
        let r = cache.report(&root, &[], &known, &starts(FROM + 3 * 86_400_000, 4), TO);
        assert_eq!(r.files_read, 0, "fichiers inchangés : relus depuis le cache");
        assert_eq!(r.conversations.len(), 1);
        assert_eq!(r.conversations[0].session_id, "s2");
    }

    #[test]
    fn tokens_since_a_line_counts_later_replies_once() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("C--p").join("auteur.jsonl");
        write(
            &file,
            &[
                // Avant le lancement de la review : ignorée.
                reply("m0", "2026-12-02T09:59:59Z", OPUS, false, (100, 100, 100, 100)),
                r#"{"type":"user","timestamp":"2026-12-02T10:00:00Z","message":{"content":"[Review #1] ..."}}"#.to_string(),
                // Une réponse sur deux lignes : comptée une fois.
                reply("m1", "2026-12-02T10:00:01Z", OPUS, false, (3, 1000, 0, 10)),
                reply("m1", "2026-12-02T10:00:02Z", OPUS, false, (3, 1000, 0, 10)),
                reply("m2", "2026-12-02T10:05:00Z", OPUS, false, (1, 50, 1000, 20)),
            ],
        );
        write(&dir.path().join("C--p").join("auteur").join("subagents").join("agent-a.jsonl"), &[reply("a1", "2026-12-02T10:01:00Z", HAIKU, true, (2, 0, 0, 7))]);
        let from = iso_ms("2026-12-02T10:00:00Z").unwrap();
        let cache = UsageCache::default();
        assert_eq!(cache.tokens_since(&file, from), t(3 + 1 + 2, 1050, 1000, 37));
        // Depuis le début : la réponse d'avant compte aussi ; depuis plus tard : rien.
        assert_eq!(cache.tokens_since(&file, 0), t(106, 1150, 1100, 137));
        assert_eq!(cache.tokens_since(&file, from + 3_600_000), Tokens::default());
        // Fichier absent : zéro.
        assert_eq!(cache.tokens_since(&dir.path().join("absent.jsonl"), 0), Tokens::default());
    }

    #[test]
    fn reads_archives_and_skips_old_files() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("projects");
        fs::create_dir_all(&root).unwrap();
        let arch = dir.path().join("archive").join("C--p");
        write(&arch.join("s3.jsonl"), &[reply("m9", "2026-12-05T08:00:00Z", OPUS, false, (1, 2, 3, 4))]);
        write(&arch.join("s3").join("subagents").join("agent-b.jsonl"), &[reply("b1", "2026-12-05T08:01:00Z", HAIKU, true, (1, 0, 0, 1))]);
        let entry = ArchiveEntry {
            session_id: "s3".into(),
            project_key: "C--p".into(),
            project_path: None,
            title: "Archivée".into(),
            message_count: 1,
            updated_at: None,
            archived_at: 0,
            original_file: String::new(),
            original_dir: None,
            archived_file: arch.join("s3.jsonl").to_string_lossy().into(),
            archived_dir: Some(arch.join("s3").to_string_lossy().into()),
        };
        let known = known_sessions(&[], std::slice::from_ref(&entry));
        let cache = UsageCache::default();
        let r = cache.report(&root, std::slice::from_ref(&entry), &known, &starts(FROM, 7), TO);
        assert_eq!(r.conversations.len(), 1);
        let c = &r.conversations[0];
        assert!(c.archived);
        assert_eq!(c.title, "Archivée");
        assert_eq!(c.tokens, t(2, 2, 3, 5));
        assert_eq!(c.subagents, t(1, 0, 0, 1));

        // Fichiers modifiés avant la période : pas même ouverts.
        let r = cache.report(&root, &[entry], &known, &[u64::MAX / 2], u64::MAX);
        assert!(r.conversations.is_empty());
        assert_eq!(r.files_read, 0);
    }
}

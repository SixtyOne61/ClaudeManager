//! Pourquoi un changement a été fait, retrouvé dans la conversation (aucun tour d'agent) : l'appel
//! d'outil d'édition qui l'a produit, la demande de l'utilisateur et le dernier texte de l'agent
//! écrit avant cet appel.
//!
//! Un appel n'est rattaché à un bloc que si ses lignes s'y retrouvent ([`Sides::touched`]) :
//!
//! - son texte (ses lignes entières, si le fichier d'avant l'appel est connu) est à un seul endroit
//!   du fichier, sans couper un mot : les lignes qu'il y a changées ;
//! - sinon (repris ensuite, ou présent plusieurs fois) : celles de ses lignes qui sont uniques dans
//!   le fichier.
//!
//! Dans le doute, il ne l'est pas : le bloc n'a que la demande de son tour (changes.rs).

use crate::fsutil::path_key;
use crate::jsonl::{str_at, Lines};
use crate::review::request::{cut, part_in, Part, MAX_MESSAGE_CHARS};
use crate::sessions::{classify_user, content_text, UserKind};
use crate::vcs::diff;
use serde::Serialize;
use serde_json::Value;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::ops::Range;
use std::path::Path;

/// Lettres et chiffres d'une ligne assez particulière pour être reconnue.
const MIN_INK: usize = 4;

/// Message de la conversation, pour y revenir.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Place {
    pub line: u32,
    pub uuid: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Request {
    pub text: String,
    /// Résumé de passation d'une suite de hand off : l'utilisateur ne l'a pas écrit.
    pub handoff: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Reason {
    /// `None` : tour ouvert par l'app ou par une autre conversation.
    pub request: Option<Request>,
    /// Dernier texte de l'agent depuis la demande. `None` : aucun, ou changement fait sans outil
    /// d'édition.
    pub said: Option<String>,
    /// `said` vient d'un sous-agent.
    pub subagent: bool,
    /// Passage de la conversation : ce texte (pour un sous-agent, ce qui a précédé son lancement),
    /// à défaut la demande.
    pub place: Option<Place>,
}

/// Bloc d'un diff. Lignes : la première et la dernière qui ont changé.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Block {
    /// Lignes retirées, dans l'ancien fichier.
    pub old: Option<[u32; 2]>,
    /// Lignes ajoutées, dans le nouveau.
    pub new: Option<[u32; 2]>,
    /// La plus récente d'abord ; jamais vide.
    pub reasons: Vec<Reason>,
}

/// Lignes changées d'un bloc, numérotées à partir de 1.
#[derive(Debug, Default)]
pub struct Hunk {
    removed: BTreeSet<u32>,
    added: BTreeSet<u32>,
}

impl Hunk {
    fn hit(&self, touched: &Hunk) -> bool {
        !self.removed.is_disjoint(&touched.removed) || !self.added.is_disjoint(&touched.added)
    }

    fn with(&self, reasons: Vec<Reason>) -> Block {
        let ends = |l: &BTreeSet<u32>| Some([*l.first()?, *l.last()?]);
        Block { old: ends(&self.removed), new: ends(&self.added), reasons }
    }
}

/// Lignes d'un bloc de diff unifié : signe (` `, `+`, `-`) et texte.
struct RawHunk<'a> {
    old_start: u32,
    new_start: u32,
    rows: Vec<(char, &'a str)>,
}

fn raw_hunks(diff: &str) -> Vec<RawHunk<'_>> {
    let start = |range: &str| range.get(1..)?.split(',').next()?.parse().ok();
    let mut out: Vec<RawHunk> = Vec::new();
    for line in diff.lines() {
        if let Some(head) = line.strip_prefix("@@ ") {
            let mut ranges = head.split(' ');
            if let (Some(old_start), Some(new_start)) = (ranges.next().and_then(start), ranges.next().and_then(start)) {
                out.push(RawHunk { old_start, new_start, rows: Vec::new() });
            }
        } else if let Some(hunk) = out.last_mut() {
            match line.chars().next() {
                Some('\\') => {}
                Some(sign @ ('+' | '-' | ' ')) => hunk.rows.push((sign, &line[1..])),
                // Ligne vide dont l'espace de tête a été retiré.
                _ => hunk.rows.push((' ', line)),
            }
        }
    }
    out
}

pub fn hunks(diff: &str) -> Vec<Hunk> {
    let numbered = |raw: RawHunk| {
        let (mut old, mut new, mut out) = (raw.old_start, raw.new_start, Hunk::default());
        for (sign, _) in raw.rows {
            if sign != '+' {
                if sign == '-' {
                    out.removed.insert(old);
                }
                old += 1;
            }
            if sign != '-' {
                if sign == '+' {
                    out.added.insert(new);
                }
                new += 1;
            }
        }
        out
    };
    raw_hunks(diff).into_iter().map(numbered).filter(|h| !h.removed.is_empty() || !h.added.is_empty()).collect()
}

/// Ancien contenu d'un fichier, d'après le nouveau et leur diff.
pub fn old_text(new: &str, diff: &str) -> String {
    let new: Vec<&str> = new.lines().collect();
    let mut out: Vec<&str> = Vec::new();
    let mut at = 0;
    for hunk in raw_hunks(diff) {
        // Un bloc sans ligne dans le nouveau fichier est placé après la ligne `new_start`.
        let empty = hunk.rows.iter().all(|(sign, _)| *sign == '-');
        let from = (hunk.new_start as usize).saturating_sub(usize::from(!empty)).clamp(at, new.len().max(at));
        out.extend(new.get(at..from).unwrap_or_default());
        at = from;
        for (sign, text) in hunk.rows {
            if sign != '+' {
                out.push(text);
            }
            if sign != '-' {
                at += 1;
            }
        }
    }
    out.extend(new.get(at..).unwrap_or_default());
    out.iter().map(|l| format!("{l}\n")).collect()
}

/// Remplacement d'un texte par un autre.
#[derive(Debug, Clone)]
pub struct Piece {
    old: String,
    new: String,
    everywhere: bool,
}

fn unix(text: &str) -> String {
    text.replace("\r\n", "\n")
}

impl Piece {
    pub fn new(old: &str, new: &str) -> Self {
        Self { old: unix(old), new: unix(new), everywhere: false }
    }

    /// Étendu à ses lignes entières, d'après le fichier d'avant l'appel : un fragment (`total`) se
    /// retrouverait dans une ligne sans rapport.
    fn widen(&mut self, original: &str) {
        let mut places = original.match_indices(&self.old).map(|(at, _)| at);
        let (Some(start), None) = (places.next(), places.next()) else { return };
        let end = start + self.old.len();
        let before = &original[original[..start].rfind('\n').map_or(0, |i| i + 1)..start];
        // Déjà en fin de ligne des deux côtés : la ligne suivante n'est pas touchée.
        let whole = self.old.ends_with('\n') && (self.new.ends_with('\n') || (self.new.is_empty() && before.is_empty()));
        let after = if whole { "" } else { original[end..].split('\n').next().unwrap_or("") };
        self.old = format!("{before}{}{after}", self.old);
        self.new = format!("{before}{}{after}", self.new);
    }
}

/// `text[at..at + len]` ne commence ni ne finit au milieu d'un mot.
fn is_whole(text: &str, at: usize, len: usize) -> bool {
    let word = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '_');
    let cuts = |i: usize| word(text[..i].chars().next_back()) && word(text[i..].chars().next());
    !cuts(at) && !cuts(at + len)
}

fn is_particular(text: &str) -> bool {
    text.chars().filter(|c| c.is_alphanumeric()).nth(MIN_INK - 1).is_some()
}

/// Contenu d'un fichier, avec de quoi y retrouver une ligne.
struct Side {
    text: String,
    /// Numéro de chaque ligne, sans ses blancs autour ; `None` : elle y est plusieurs fois.
    lines: HashMap<String, Option<u32>>,
}

impl Side {
    fn new(text: &str) -> Self {
        let text = unix(text);
        let mut lines = HashMap::new();
        for (n, line) in (1..).zip(text.lines()) {
            lines.entry(line.trim().to_string()).and_modify(|at| *at = None).or_insert(Some(n));
        }
        Self { text, lines }
    }

    /// Lignes du fichier qui correspondent aux lignes `changed` de `part`.
    fn find(&self, part: &str, changed: &[usize], everywhere: bool) -> BTreeSet<u32> {
        let whole = part.trim_end_matches('\n');
        if changed.is_empty() || !is_particular(whole) {
            return BTreeSet::new();
        }
        let mut places = self.text.match_indices(whole).map(|(at, _)| at).filter(|at| is_whole(&self.text, *at, whole.len()));
        let first = places.next();
        let rest: Vec<usize> = places.collect();
        if let Some(first) = first.filter(|_| everywhere || rest.is_empty()) {
            let mut out = BTreeSet::new();
            let (mut read, mut line) = (0, 1);
            for at in std::iter::once(first).chain(rest) {
                line += self.text[read..at].matches('\n').count() as u32;
                read = at;
                out.extend(changed.iter().map(|i| line + *i as u32));
            }
            return out;
        }
        let part: Vec<&str> = part.lines().collect();
        let known = |i: &usize| {
            let line = part.get(*i)?.trim();
            is_particular(line).then(|| self.lines.get(line).copied().flatten()).flatten()
        };
        changed.iter().filter_map(known).collect()
    }
}

/// Un fichier avant et après.
pub struct Sides {
    old: Side,
    new: Side,
}

impl Sides {
    pub fn new(old: &str, new: &str) -> Self {
        Self { old: Side::new(old), new: Side::new(new) }
    }

    /// Lignes du diff dues à ce remplacement, pour autant qu'on les reconnaisse.
    pub fn touched(&self, piece: &Piece) -> Hunk {
        let (removed, added) = diff::changed_lines(&piece.old, &piece.new);
        Hunk { removed: self.old.find(&piece.old, &removed, piece.everywhere), added: self.new.find(&piece.new, &added, piece.everywhere) }
    }
}

/// Ce qui précède une action de l'agent.
#[derive(Debug, Clone, Default)]
struct Context {
    request: Option<(Request, Place)>,
    said: Option<(String, Place)>,
}

impl Context {
    fn place(&self) -> Option<Place> {
        self.said.as_ref().map(|(_, p)| p).or(self.request.as_ref().map(|(_, p)| p)).cloned()
    }

    fn reason(&self) -> Option<Reason> {
        let place = self.place()?;
        Some(Reason { request: self.request.as_ref().map(|(r, _)| r.clone()), said: self.said.as_ref().map(|(t, _)| t.clone()), subagent: false, place: Some(place) })
    }
}

/// Appel d'un outil d'édition.
struct Call {
    at: u64,
    id: String,
    path: String,
    pieces: Vec<Piece>,
    reason: Option<Reason>,
}

/// Remplacements d'un appel. `None` : pas un outil d'édition de texte.
fn pieces(name: &str, input: &Value) -> Option<Vec<Piece>> {
    let piece = |v: &Value| Piece { everywhere: v["replace_all"] == true, ..Piece::new(str_at(v, "old_string").unwrap_or(""), str_at(v, "new_string").unwrap_or("")) };
    match name {
        "Edit" => Some(vec![piece(input)]),
        "MultiEdit" => Some(input["edits"].as_array()?.iter().map(piece).collect()),
        "Write" => Some(vec![Piece::new("", str_at(input, "content")?)]),
        _ => None,
    }
}

/// Rapport d'un sous-agent, écrit comme un message de l'utilisateur. Une balise citée plus loin dans
/// un message n'en est pas un.
fn is_agent_report(raw: &str) -> bool {
    let text = raw.trim_start();
    text.strip_prefix("Another Claude session sent a message:").unwrap_or(text).trim_start().starts_with("<agent-message ")
}

/// Fil d'une conversation ou d'un sous-agent, lu en entier.
#[derive(Default)]
struct Thread {
    calls: Vec<Call>,
    /// Demandes, dans l'ordre. `None` : message tapé par l'app, ou reçu d'une autre conversation.
    requests: Vec<(u64, Option<Reason>)>,
    /// Ce qui a précédé le lancement de chaque sous-agent, par appel.
    launches: HashMap<String, Context>,
    /// Appel qui a lancé chaque sous-agent, par identifiant d'agent.
    agents: HashMap<String, String>,
}

impl Thread {
    /// `agent` : fil d'un sous-agent, où la consigne n'est pas une demande de l'utilisateur.
    fn read(path: &Path, agent: bool) -> Self {
        let mut out = Self::default();
        let mut now = Context::default();
        // Contexte d'avant une commande `/…`, si c'est Claude Code qui l'exécute (`/model`…).
        let mut before_command = None;
        let mut failed = HashSet::new();
        let mut originals = HashMap::new();
        let Some(mut lines) = Lines::open(path) else { return out };
        while let Some((_, line, text)) = lines.next_line() {
            if !text.contains("\"user\"") && !text.contains("\"assistant\"") {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(text) else { continue };
            let at = str_at(&v, "timestamp").and_then(crate::messages::iso_ms).unwrap_or(0);
            let place = || Place { line, uuid: str_at(&v, "uuid").map(str::to_string) };
            // Ancien format : les sous-agents sont dans le fichier de la conversation.
            let inner = !agent && v["isSidechain"] == true;
            let content = &v["message"]["content"];
            let blocks = content.as_array().map(Vec::as_slice).unwrap_or_default();
            match str_at(&v, "type") {
                Some("assistant") => {
                    for b in blocks {
                        match str_at(b, "type") {
                            Some("text") if !inner => {
                                let text = str_at(b, "text").unwrap_or("").trim();
                                if !text.is_empty() {
                                    now.said = Some((cut(text, MAX_MESSAGE_CHARS), place()));
                                }
                            }
                            Some("tool_use") => {
                                let (id, name, input) = (str_at(b, "id").unwrap_or(""), str_at(b, "name").unwrap_or(""), &b["input"]);
                                if let (Some(pieces), Some(path)) = (pieces(name, input), str_at(input, "file_path")) {
                                    out.calls.push(Call { at, id: id.to_string(), path: path_key(path), pieces, reason: now.reason() });
                                } else if matches!(name, "Task" | "Agent") {
                                    out.launches.insert(id.to_string(), now.clone());
                                }
                            }
                            _ => {}
                        }
                    }
                }
                Some("user") => {
                    let result = &v["toolUseResult"];
                    for b in blocks.iter().filter(|b| b["type"] == "tool_result") {
                        let id = str_at(b, "tool_use_id").unwrap_or("").to_string();
                        if let Some(agent) = str_at(result, "agentId") {
                            out.agents.insert(agent.to_string(), id.clone());
                        }
                        if let Some(original) = str_at(result, "originalFile") {
                            originals.insert(id.clone(), unix(original));
                        }
                        if b["is_error"] == true {
                            failed.insert(id);
                        }
                    }
                    if inner || agent || v["isCompactSummary"] == true {
                        continue;
                    }
                    if !crate::messages::received_in(&v).is_empty() {
                        now = Context::default();
                        out.requests.push((at, None));
                        continue;
                    }
                    let raw = content_text(content);
                    if v["isMeta"] == true || is_agent_report(&raw) {
                        continue;
                    }
                    let request = match classify_user(&raw) {
                        Some(UserKind::Text(text)) => match part_in(&text) {
                            Some(Part::Message(text)) => Some(Request { text, handoff: false }),
                            Some(Part::Handoff(text)) => Some(Request { text, handoff: true }),
                            Some(Part::Omitted(_)) | None => None,
                        },
                        Some(UserKind::Command(name, args)) => {
                            before_command = Some(now.clone());
                            Some(Request { text: cut(&format!("{name} {args}"), MAX_MESSAGE_CHARS), handoff: false })
                        }
                        Some(UserKind::CommandOutput(_)) => {
                            if let Some(before) = before_command.take() {
                                now = before;
                                out.requests.pop();
                            }
                            continue;
                        }
                        Some(UserKind::Interrupted) | None => continue,
                    };
                    if !matches!(classify_user(&raw), Some(UserKind::Command(..))) {
                        before_command = None;
                    }
                    now = Context { request: request.map(|r| (r, place())), said: None };
                    out.requests.push((at, now.reason()));
                }
                _ => {}
            }
        }
        // Refusé ou en échec : rien n'a été écrit.
        out.calls.retain(|c| !failed.contains(&c.id));
        for call in &mut out.calls {
            let ([piece], Some(original)) = (call.pieces.as_mut_slice(), originals.remove(&call.id)) else { continue };
            if piece.old.is_empty() {
                // Un fichier réécrit en entier : seules les lignes qui ont changé comptent.
                piece.old = original;
            } else if !piece.everywhere {
                piece.widen(&original);
            }
        }
        out
    }
}

/// Ce que la conversation dit de ses changements.
#[derive(Default)]
pub struct Story {
    /// Appels d'édition, sous-agents compris, du plus récent au plus ancien.
    calls: Vec<Call>,
    requests: Vec<(u64, Option<Reason>)>,
}

impl Story {
    /// `during` : appels à garder.
    pub fn read(transcript: &Path, during: Range<u64>) -> Self {
        let main = Thread::read(transcript, false);
        let mut calls = main.calls;
        for file in crate::usage::subagent_files(&transcript.with_extension("")) {
            let launch = launch_of(&file, &main.agents).and_then(|id| main.launches.get(&id));
            calls.extend(Thread::read(&file, true).calls.into_iter().map(|call| {
                let said = call.reason.and_then(|r| r.said);
                let before = launch.and_then(Context::reason);
                let reason = match (said, before) {
                    (None, before) => before,
                    (said, None) => Some(Reason { request: None, said, subagent: true, place: None }),
                    (said, Some(before)) => Some(Reason { said, subagent: true, ..before }),
                };
                Call { reason, ..call }
            }));
        }
        calls.retain(|c| during.contains(&c.at));
        calls.sort_by_key(|c| std::cmp::Reverse(c.at));
        Self { calls, requests: main.requests }
    }

    /// Demande qui a ouvert le tour, comme dans la liste des tours. `None` : inconnue.
    pub fn request_in(&self, during: &Range<u64>) -> Option<Reason> {
        self.requests.iter().find(|(at, _)| during.contains(at))?.1.clone()
    }

    /// Raisons de chaque bloc de `path`, d'après les appels qui l'ont produit. `None` : aucun appel
    /// ne correspond.
    pub fn of_calls(&self, path: &Path, sides: &Sides, hunks: &[Hunk]) -> Vec<Option<Vec<Reason>>> {
        let key = path_key(&path.to_string_lossy());
        let mut out: Vec<Option<Vec<Reason>>> = hunks.iter().map(|_| None).collect();
        for call in self.calls.iter().filter(|c| c.path == key) {
            let touched: Vec<Hunk> = call.pieces.iter().map(|p| sides.touched(p)).collect();
            for (hunk, reasons) in hunks.iter().zip(&mut out) {
                if touched.iter().any(|t| hunk.hit(t)) {
                    let reasons = reasons.get_or_insert_default();
                    // Plusieurs appels à la suite d'un même texte : une seule raison.
                    reasons.extend(call.reason.clone().filter(|r| !reasons.contains(r)));
                }
            }
        }
        out
    }
}

/// Appel qui a lancé le sous-agent dont `file` est le fil.
fn launch_of(file: &Path, agents: &HashMap<String, String>) -> Option<String> {
    let meta = crate::fsutil::read_json(&file.with_extension("meta.json"));
    let noted = meta.as_ref().and_then(|m| str_at(m, "toolUseId")).map(str::to_string);
    noted.or_else(|| agents.get(file.file_stem()?.to_str()?.strip_prefix("agent-")?).cloned())
}

/// Un fichier changé, dont on cherche les raisons.
pub struct Asked {
    pub sides: Sides,
    hunks: Vec<Hunk>,
    reasons: Vec<Option<Vec<Reason>>>,
}

impl Asked {
    pub fn new(story: &Story, path: &Path, old: &str, new: &str, diff: &str) -> Self {
        let (sides, hunks) = (Sides::new(old, new), hunks(diff));
        let reasons = story.of_calls(path, &sides, &hunks);
        Self { sides, hunks, reasons }
    }

    /// Il reste des blocs sans appel.
    pub fn is_open(&self) -> bool {
        self.reasons.iter().any(Option::is_none)
    }

    /// Donne la demande d'un tour aux blocs sans appel. `change` : ce que ce tour a fait du fichier ;
    /// `None` : il a tout fait.
    pub fn fill(&mut self, change: Option<&Piece>, request: Option<&Reason>) {
        let touched = change.map(|p| self.sides.touched(p));
        for (hunk, reasons) in self.hunks.iter().zip(&mut self.reasons) {
            if reasons.is_none() && touched.as_ref().is_none_or(|t| hunk.hit(t)) {
                *reasons = Some(request.cloned().into_iter().collect());
            }
        }
    }

    /// Blocs qui ont une raison.
    pub fn blocks(self) -> Vec<Block> {
        let known = |(hunk, reasons): (&Hunk, Option<Vec<Reason>>)| Some(hunk.with(reasons.filter(|r| !r.is_empty())?));
        self.hunks.iter().zip(self.reasons).filter_map(known).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;

    fn at(s: u32) -> String {
        format!("1970-01-01T00:00:{s:02}.000Z")
    }

    fn user(s: u32, text: &str) -> Value {
        json!({"type": "user", "timestamp": at(s), "uuid": format!("u{s}"), "message": {"content": text}})
    }

    fn says(s: u32, text: &str) -> Value {
        json!({"type": "assistant", "timestamp": at(s), "uuid": format!("a{s}"), "message": {"content": [{"type": "text", "text": text}]}})
    }

    fn uses(s: u32, name: &str, input: Value) -> Value {
        json!({"type": "assistant", "timestamp": at(s), "message": {"content": [{"type": "tool_use", "id": format!("t{s}"), "name": name, "input": input}]}})
    }

    fn edit(s: u32, old: &str, new: &str) -> Value {
        uses(s, "Edit", json!({"file_path": "C:/p/a.ts", "old_string": old, "new_string": new}))
    }

    /// Résultat de l'appel de la seconde `s`.
    fn result(s: u32, is_error: bool, more: Value) -> Value {
        json!({"type": "user", "timestamp": at(s), "message": {"content": [{"type": "tool_result", "tool_use_id": format!("t{s}"), "is_error": is_error, "content": "x"}]}, "toolUseResult": more})
    }

    fn write(path: &Path, lines: &[Value]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, lines.iter().map(|l| format!("{l}\n")).collect::<String>()).unwrap();
    }

    /// Raisons de chaque bloc de `a.ts` : `demande / texte de l'agent`, `?` sans appel.
    fn whys_with(lines: &[Value], agents: &[(&str, &[Value])], old: &str, new: &str) -> Vec<String> {
        let tmp = tempfile::tempdir().unwrap();
        let main = tmp.path().join("s.jsonl");
        write(&main, lines);
        for (name, lines) in agents {
            write(&tmp.path().join("s/subagents").join(format!("agent-{name}.jsonl")), lines);
        }
        let story = Story::read(&main, 0..u64::MAX);
        let of = |r: &Reason| format!("{} / {}{}", r.request.as_ref().map_or("-", |q| &q.text), if r.subagent { "agent : " } else { "" }, r.said.as_deref().unwrap_or("-"));
        let asked = Asked::new(&story, Path::new("C:/p/a.ts"), old, new, &diff::unified("a.ts", old, new, false));
        asked.reasons.iter().map(|b| b.as_ref().map_or("?".into(), |l| l.iter().map(of).collect::<Vec<_>>().join(" | "))).collect()
    }

    fn whys(lines: &[Value], old: &str, new: &str) -> Vec<String> {
        whys_with(lines, &[], old, new)
    }

    #[test]
    fn one_call_with_the_text_before_it() {
        let lines = [user(1, "Avant"), says(2, "Fini."), user(3, "Renomme"), says(4, "Je cherche."), says(5, "Je renomme."), edit(6, "let foo", "let total"), says(7, "Voilà.")];
        assert_eq!(whys(&lines, "  let foo = 1;\n", "  let total = 1;\n"), ["Renomme / Je renomme."]);
        // Sans texte depuis la demande : pas la réponse du tour d'avant.
        let lines = [user(1, "Avant"), says(2, "Fini."), user(3, "Renomme"), edit(6, "let foo", "let total")];
        assert_eq!(whys(&lines, "let foo = 1;\n", "let total = 1;\n"), ["Renomme / -"]);
    }

    #[test]
    fn several_calls_most_recent_first() {
        let lines = [
            user(1, "Ajoute"),
            says(2, "D'abord."),
            edit(3, "début", "début\npremière"),
            edit(4, "première", "première\ndeuxième"),
            says(5, "Ensuite."),
            edit(6, "deuxième", "deuxième\ntroisième"),
        ];
        assert_eq!(whys(&lines, "début\n", "début\npremière\ndeuxième\ntroisième\n"), ["Ajoute / Ensuite. | Ajoute / D'abord."]);
    }

    #[test]
    fn block_edited_twice_keeps_both_calls() {
        let lines = [user(1, "A"), edit(2, "valeur un", "valeur deux"), user(3, "B"), edit(4, "valeur deux", "valeur trois")];
        assert_eq!(whys(&lines, "valeur un\n", "valeur trois\n"), ["B / - | A / -"]);
        // Repris ensuite par le shell : le dernier appel n'a plus rien dans le fichier.
        assert_eq!(whys(&lines[2..], "valeur un\n", "valeur quatre\n"), ["?"]);
    }

    #[test]
    fn a_call_only_explains_its_own_block() {
        let sep = "x\n".repeat(10);
        let (old, new) = (format!("return null;\n{sep}un deux\n"), format!("return vide;\n}}\n{sep}un trois\n}}\n"));
        let lines = [user(1, "Fin"), edit(2, "un deux", "un trois\n}")];
        assert_eq!(whys(&lines, &old, &new), ["?", "Fin / -"]);
        // Même texte à deux endroits : on ne sait pas lequel, sauf si l'appel les a tous changés.
        let (old, new) = (format!("avant\n{sep}avant\n"), format!("après\n{sep}après\n"));
        let mut call = edit(2, "avant", "après");
        assert_eq!(whys(&[user(1, "Tout"), call.clone()], &old, &new), ["?", "?"]);
        call["message"]["content"][0]["input"]["replace_all"] = json!(true);
        assert_eq!(whys(&[user(1, "Tout"), call], &old, &new), ["Tout / -", "Tout / -"]);
    }

    #[test]
    fn a_reworked_fragment_does_not_explain_another_line() {
        let sep = "x\n".repeat(10);
        let old = format!("let compte = 1;\n{sep}");
        let call = [user(1, "Renomme"), edit(2, "compte", "total")];
        // Repris par le shell, qui ajoute ailleurs une ligne contenant le mot.
        let new = format!("let somme = 1;\n{sep}const subtotal = 0;\n");
        assert_eq!(whys(&call, &old, &new)[1], "?");
        // Même entier : la ligne de l'appel, connue par le fichier d'avant, n'est plus là.
        let new = format!("let somme = 1;\n{sep}const total = 0;\n");
        let known = [call[0].clone(), call[1].clone(), result(2, false, json!({"originalFile": old}))];
        assert_eq!(whys(&known, &old, &new)[1], "?");
        // Pas repris : toujours reconnu, même coupé au milieu d'un mot.
        let known = [user(1, "Renomme"), edit(2, "pte = 1", "pteur = 1"), result(2, false, json!({"originalFile": old}))];
        assert_eq!(whys(&known, &old, &old.replace("compte", "compteur")), ["Renomme / -"]);
    }

    #[test]
    fn widened_to_whole_lines() {
        let widen = |old: &str, new: &str| {
            let mut p = Piece::new(old, new);
            p.widen("un\n  deux trois\nquatre\n");
            (p.old, p.new)
        };
        let of = |a: &str, b: &str| (a.to_string(), b.to_string());
        assert_eq!(widen("deux", "2"), of("  deux trois", "  2 trois"));
        assert_eq!(widen("trois\n", "3\n"), of("  deux trois\n", "  deux 3\n"));
        assert_eq!(widen("un\n", ""), of("un\n", ""));
        assert_eq!(widen("trois\n", ""), of("  deux trois\nquatre", "  deux quatre"));
        // Absent, ou présent plusieurs fois : tel quel.
        assert_eq!(widen("cinq", "5"), of("cinq", "5"));
        assert_eq!(widen("u", "v"), of("u", "v"));
    }

    #[test]
    fn failed_calls_and_other_files_are_ignored() {
        let other = uses(3, "Write", json!({"file_path": "C:/p/b.ts", "content": "valeur deux\n"}));
        let lines = [user(1, "A"), edit(2, "valeur un", "valeur deux"), result(2, true, json!("Error")), other];
        assert_eq!(whys(&lines, "valeur un\n", "valeur deux\n"), ["?"]);
    }

    #[test]
    fn rewritten_file_explains_only_what_it_changed() {
        let sep = "x\n".repeat(10);
        let (old, mid, new) = (format!("premier\n{sep}dernier\n"), format!("shell\n{sep}dernier\n"), format!("shell\n{sep}nouveau\n"));
        let call = uses(2, "Write", json!({"file_path": "C:\\p\\a.ts", "content": new.replace('\n', "\r\n")}));
        let lines = [user(1, "Réécris"), call, result(2, false, json!({"originalFile": mid}))];
        assert_eq!(whys(&lines, &old, &new), ["?", "Réécris / -"]);
        // Fichier créé, puis une ligne retouchée.
        let lines = [user(1, "Crée"), uses(2, "Write", json!({"file_path": "C:/p/a.ts", "content": "ligne un\nligne deux\n"}))];
        assert_eq!(whys(&lines, "", "ligne un\nligne trois\n"), ["Crée / -"]);
    }

    #[test]
    fn subagent_uses_the_request_that_launched_it() {
        let main = [
            user(1, "Corrige"),
            says(2, "Je délègue."),
            uses(3, "Agent", json!({"prompt": "Fais-le"})),
            result(3, false, json!({"agentId": "x1"})),
            user(4, "Autre chose"),
        ];
        let agent = [user(5, "Fais-le"), says(6, "Je corrige."), edit(7, "valeur un", "valeur deux")];
        let run = |agent: &[Value]| whys_with(&main, &[("x1", agent)], "valeur un\n", "valeur deux\n");
        assert_eq!(run(&agent), ["Corrige / agent : Je corrige."]);
        assert_eq!(run(&[user(5, "Fais-le"), edit(7, "valeur un", "valeur deux")]), ["Corrige / Je délègue."]);
        // Lancement inconnu : la consigne n'est pas une demande de l'utilisateur.
        assert_eq!(whys_with(&main, &[("x2", &agent)], "valeur un\n", "valeur deux\n"), ["- / agent : Je corrige."]);
    }

    #[test]
    fn texts_typed_by_the_app_are_not_requests() {
        let run = |text: &str| whys(&[user(1, "Vraie demande"), user(2, text), says(3, "Je corrige."), edit(4, "valeur un", "valeur deux")], "valeur un\n", "valeur deux\n");
        assert_eq!(run("[Review] Un reviewer a relu ton travail."), ["- / Je corrige."]);
        assert_eq!(run(crate::skills::MARKER), ["- / Je corrige."]);
        assert_eq!(run(&crate::handoff::first_message("Export", "## Objectif", None)), ["## Objectif / Je corrige."]);
        // Tâche de fond : la demande reste celle d'avant.
        assert_eq!(run("<task-notification>fini</task-notification>"), ["Vraie demande / Je corrige."]);
        // Rapport d'un sous-agent : de même, mais pas un message qui en cite un.
        let report = "Another Claude session sent a message:\n<agent-message from=\"a34d\">\nRapport\n</agent-message>";
        assert_eq!(run(report), ["Vraie demande / Je corrige."]);
        assert_eq!(run("Que veut dire <agent-message from> ?"), ["Que veut dire <agent-message from> ? / Je corrige."]);
        assert_eq!(run("<command-name>/tdd</command-name><command-args>le menu</command-args>"), ["/tdd le menu / Je corrige."]);
        let lines = [user(1, "Demande"), user(2, "<command-name>/model</command-name>"), user(3, "<local-command-stdout>ok</local-command-stdout>"), edit(4, "valeur un", "valeur deux")];
        assert_eq!(whys(&lines, "valeur un\n", "valeur deux\n"), ["Demande / -"]);
    }

    #[test]
    fn old_text_from_the_diff() {
        let sep = "x\n".repeat(10);
        for (old, new) in [
            (format!("a\n{sep}b\nc\n"), format!("A\nplus\n{sep}c\n")),
            (format!("a\nb\n{sep}"), sep.clone()),
            (sep.clone(), format!("{sep}fin\n")),
            (String::new(), "a\nb\n".into()),
            ("a\nb\n".into(), String::new()),
        ] {
            assert_eq!(old_text(&new, &diff::unified("a", &old, &new, false)), old);
        }
        assert_eq!(old_text("un\ntrois\n", "@@ -1,3 +1,2 @@\n un\n-deux\n trois\n"), "un\ndeux\ntrois\n");
        // Sans contexte : placé après la ligne 1.
        assert_eq!(old_text("un\ntrois\n", "@@ -2,1 +1,0 @@\n-deux\n"), "un\ndeux\ntrois\n");
    }
}

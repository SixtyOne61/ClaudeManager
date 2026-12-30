//! **Changelist de conversation** (p4) : l'app crée une changelist en attente
//! `[Claude] <titre>` pour une conversation, et y ouvre d'elle-même chaque fichier que l'agent
//! modifie (ADR 0005). L'agent ne lance jamais de commande p4.
//!
//! Le travail se fait dans la sous-commande `hook` (voir activity.rs), lancée par Claude Code :
//! - `PreToolUse` sur Edit, MultiEdit, Write, NotebookEdit d'un fichier qui existe :
//!   `p4 edit -c <CL>` (le fichier est en lecture seule tant qu'il n'est pas ouvert) ;
//! - `PostToolUse` sur Write : `p4 add -c <CL>` (nouveau fichier ; sans effet sur un fichier
//!   déjà suivi).
//!
//! L'état de chaque conversation est dans `%APPDATA%\claude-manager\changelists\<id>.json`
//! ([`ConvState`]) : gestionnaire de versions du dossier (détecté une fois), changelist, et
//! dernière erreur p4 (montrée comme suggestion 💡, règle `p4`). Un fichier par conversation :
//! deux hooks de conversations différentes n'écrivent jamais le même fichier.
//!
//! La changelist n'est créée que pour un fichier qui va vraiment y entrer (simulation `-n`
//! d'abord) : ni fichier hors du workspace, ni fichier déjà ouvert ailleurs.
//!
//! Une conversation lancée pour un ticket du Chantier n'a pas sa propre changelist : elle
//! partage celle de son lot (`ConvState::lot`, voir ticket.rs).
//!
//! Un échec ne bloque jamais l'outil : le hook se termine toujours avec succès.

use super::ticket::{self, LotRef};
use super::{p4, Kind, Repo};
use crate::config::AppPaths;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};

/// Dernière erreur p4 d'une conversation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VcsError {
    pub message: String,
    /// ms depuis 1970.
    pub at: u64,
}

/// État de gestion de versions d'une conversation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvState {
    /// Dossier pour lequel `kind` a été détecté.
    pub cwd: String,
    pub kind: Kind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
    /// Changelist de conversation (numéro), une fois créée.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change: Option<String>,
    /// Ticket du Chantier : lot dont la conversation partage la changelist (`change` reste vide).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lot: Option<LotRef>,
    /// Ticket du Chantier : conversation dont le lancement a pris la photo de départ.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<VcsError>,
}

impl ConvState {
    pub fn new(cwd: &str, repo: &Repo) -> Self {
        Self { cwd: cwd.to_string(), kind: repo.kind, client: repo.client.clone(), user: repo.user.clone(), change: None, lot: None, base: None, last_error: None }
    }

    /// Changelist de la conversation : celle de son lot pour un ticket du Chantier.
    fn current(&self, app_dir: &Path) -> Option<String> {
        match &self.lot {
            Some(lot) => ticket::lot_change(app_dir, lot),
            None => self.change.clone(),
        }
    }

    fn set_current(&mut self, app_dir: &Path, change: Option<&str>) {
        match &self.lot {
            Some(lot) => ticket::set_lot_change(app_dir, lot, change),
            None => self.change = change.map(str::to_string),
        }
    }

    /// Description de la changelist à créer pour cette conversation.
    fn description(&self, transcript: Option<&str>, session_id: &str) -> String {
        let title = match &self.lot {
            Some(l) => l.title.clone(),
            None => conversation_title(transcript, session_id),
        };
        format!("[Claude] {title}")
    }

    fn repo(&self) -> Repo {
        Repo { kind: self.kind, root: PathBuf::from(&self.cwd), client: self.client.clone(), user: self.user.clone() }
    }
}

pub(crate) fn dir(app_dir: &Path) -> PathBuf {
    app_dir.join("changelists")
}

fn file(app_dir: &Path, session_id: &str) -> Option<PathBuf> {
    crate::actions::validate_session_id(session_id).ok()?;
    Some(dir(app_dir).join(format!("{session_id}.json")))
}

pub fn load(app_dir: &Path, session_id: &str) -> Option<ConvState> {
    let text = std::fs::read_to_string(file(app_dir, session_id)?).ok()?;
    serde_json::from_str(&text).ok()
}

pub(super) fn save(app_dir: &Path, session_id: &str, s: &ConvState) {
    let Some(path) = file(app_dir, session_id) else { return };
    let _ = std::fs::create_dir_all(dir(app_dir));
    if let Ok(data) = serde_json::to_vec_pretty(s) {
        let _ = crate::fsutil::write_atomic(&path, &data);
    }
}

/// Rattache une changelist existante à la conversation (retrouvée par les fichiers qu'elle a
/// modifiés, voir [`edited_files`]) : le hook y ouvrira les prochaines modifications. Un état
/// détecté autrement que p4 (ex. `.git` égaré, détecté par une version précédente) est remplacé.
/// Un ticket du Chantier garde la changelist de son lot.
pub fn adopt(app_dir: &Path, session_id: &str, cwd: &str, repo: &Repo, change: &str) {
    let mut s = load(app_dir, session_id).filter(|s| s.kind == Kind::P4).unwrap_or_else(|| ConvState::new(cwd, repo));
    if s.lot.is_some() {
        return;
    }
    s.change = Some(change.to_string());
    save(app_dir, session_id, &s);
}

/// Fichiers modifiés par une conversation : chemins des appels d'outils Edit, MultiEdit, Write
/// et NotebookEdit de son `.jsonl` (tout le fichier, dans l'ordre, sans doublon).
pub fn edited_files(transcript: &Path) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for (_, p) in edits_in(transcript, 0..u64::MAX) {
        if !out.contains(&p) {
            out.push(p);
        }
    }
    out
}

/// Chaque modification de [`edited_files`] écrite dans `during`, avec son heure (ms depuis 1970 ; 0
/// si la ligne n'en a pas).
pub fn edits_in(transcript: &Path, during: std::ops::Range<u64>) -> Vec<(u64, String)> {
    let Ok(text) = std::fs::read_to_string(transcript) else { return Vec::new() };
    let mut out = Vec::new();
    for line in text.lines().filter(|l| l.contains("\"tool_use\"")) {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let at = v["timestamp"].as_str().and_then(crate::messages::iso_ms).unwrap_or(0);
        if !during.contains(&at) {
            continue;
        }
        let Some(items) = v["message"]["content"].as_array() else { continue };
        for item in items.iter().filter(|i| i["type"] == "tool_use") {
            out.extend(file_of(item["name"].as_str().unwrap_or(""), &item["input"]).map(|p| (at, p)));
        }
    }
    out
}

/// Fichiers ouverts par les commandes p4 de l'agent lui-même (`p4 edit`, `add`, `delete` lancés dans
/// un shell) : chemins dépôt des lignes `//depot/x#3 - opened for edit` des résultats d'outils.
/// Les lignes de `p4 opened` (`- edit change 12`) ne comptent pas : elles citent aussi les fichiers
/// d'autres conversations.
fn opened_by_commands(transcript: &Path) -> Vec<String> {
    let Ok(text) = std::fs::read_to_string(transcript) else { return Vec::new() };
    let mut out: Vec<String> = Vec::new();
    for line in text.lines().filter(|l| l.contains(" - opened for ")) {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let Some(items) = v["message"]["content"].as_array() else { continue };
        for item in items.iter().filter(|i| i["type"] == "tool_result") {
            let texts: Vec<&str> = match &item["content"] {
                Value::String(s) => vec![s],
                Value::Array(parts) => parts.iter().filter_map(|p| p["text"].as_str()).collect(),
                _ => Vec::new(),
            };
            for l in texts.iter().flat_map(|t| t.lines()) {
                let Some((file, _)) = l.split_once(" - opened for ") else { continue };
                let path = file.rsplit_once('#').map_or(file, |(p, _)| p);
                if path.starts_with("//") && !out.iter().any(|o| o == path) {
                    out.push(path.to_string());
                }
            }
        }
    }
    out
}

/// Changelist d'une conversation qui n'en a pas d'enregistrée, retrouvée par ses fichiers : ceux de
/// ses outils d'édition ; s'ils ne donnent aucune changelist numérotée, ceux qu'elle a ouverts par
/// ses propres commandes p4 (fichiers modifiés par un shell, changelist créée par l'agent).
pub fn find(repo: &Repo, transcript: &Path) -> Option<String> {
    match p4::changelist_of_files(repo, &edited_files(transcript)) {
        Some(c) if c != "default" => Some(c),
        other => p4::changelist_of_files(repo, &opened_by_commands(transcript)).or(other),
    }
}

/// Changelist où ajouter des fichiers à la main : celle de la conversation (ou de son lot), créée
/// si elle n'existe pas ou n'est plus en attente. Y ajoute `files` (chemins locaux) ; une
/// changelist créée pour rien est supprimée.
pub fn add_files(app_dir: &Path, session_id: &str, cwd: &str, repo: &Repo, transcript: Option<&str>, files: &[String]) -> Result<(), String> {
    crate::actions::validate_session_id(session_id)?;
    let _lock = file(app_dir, session_id).and_then(|p| Lock::acquire(p.with_extension("lock")));
    let mut state = load(app_dir, session_id).filter(|s| s.kind == Kind::P4).unwrap_or_else(|| ConvState::new(cwd, repo));
    let _lot_lock = state.lot.as_ref().and_then(|l| ticket::lock_lot(app_dir, l));
    let current = state.current(app_dir).filter(|c| c == "default" || p4::is_pending(repo, c) != Some(false));
    if let Some(change) = &current {
        return p4::add_to_changelist(repo, change, files);
    }
    let change = p4::create_changelist(repo, &state.description(transcript, session_id))
        .map_err(|e| crate::ui_error::ui_err("vcs.commandFailed", serde_json::json!({ "detail": e })))?;
    let added = p4::add_to_changelist(repo, &change, files);
    let unused = p4::has_opened(repo, &change) == Some(false) && p4::delete_changelist(repo, &change).is_ok();
    state.set_current(app_dir, (!unused).then_some(change.as_str()));
    save(app_dir, session_id, &state);
    added
}

pub fn changelist_of(app_dir: &Path, session_id: &str) -> Option<String> {
    load(app_dir, session_id)?.current(app_dir)
}

/// Hand off : la suite continue dans la changelist de la parente (et garde le lot et la photo de
/// départ de son ticket). Sinon, les fichiers déjà ouverts manqueraient à sa changelist.
pub fn inherit(app_dir: &Path, parent: &str, successor: &str) {
    if let Some(s) = load(app_dir, parent).filter(|s| s.kind == Kind::P4) {
        save(app_dir, successor, &ConvState { last_error: None, ..s });
    }
}

/// Oublie la changelist d'une conversation (soumise) : la modification suivante en crée une
/// nouvelle. Pour un ticket du Chantier, c'est celle du lot, pour toutes ses conversations.
pub fn forget(app_dir: &Path, session_id: &str) {
    if let Some(mut s) = load(app_dir, session_id) {
        s.set_current(app_dir, None);
        s.last_error = None;
        save(app_dir, session_id, &s);
    }
}

/// État de chaque conversation : `(conversation, état)`.
pub(super) fn states(app_dir: &Path) -> impl Iterator<Item = (String, ConvState)> + '_ {
    std::fs::read_dir(dir(app_dir)).into_iter().flatten().flatten().filter_map(|e| {
        let id = e.path().file_stem()?.to_string_lossy().to_string();
        let s = load(app_dir, &id)?;
        Some((id, s))
    })
}

/// Dernière erreur p4 de chaque conversation : `(conversation, erreur)`.
pub fn errors(app_dir: &Path) -> Vec<(String, VcsError)> {
    states(app_dir).filter_map(|(id, s)| Some((id, s.last_error?))).collect()
}

/// Observe le dossier des états et appelle `on_change` quand l'un d'eux change (les
/// suggestions de la règle `p4` sont alors recalculées).
pub fn start_watcher(app: tauri::AppHandle, app_dir: &Path, on_change: fn(&tauri::AppHandle)) {
    use notify::{RecursiveMode, Watcher};
    let d = dir(app_dir);
    if std::fs::create_dir_all(&d).is_err() {
        return;
    }
    let (tx, rx) = std::sync::mpsc::channel::<()>();
    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if res.is_ok_and(|e| e.paths.iter().any(|p| p.extension().is_some_and(|x| x == "json"))) {
            let _ = tx.send(());
        }
    });
    let Ok(mut watcher) = watcher else { return };
    if watcher.watch(&d, RecursiveMode::NonRecursive).is_err() {
        return;
    }
    std::thread::spawn(move || {
        let _watcher = watcher;
        while rx.recv().is_ok() {
            // Regroupe les évènements d'une même écriture.
            while rx.recv_timeout(std::time::Duration::from_millis(100)).is_ok() {}
            on_change(&app);
        }
    });
}

/// Ce que le hook doit faire pour un appel d'outil.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Action {
    /// `p4 edit` : le fichier existe et va être modifié.
    Edit(String),
    /// `p4 add` : le fichier vient d'être écrit (peut-être créé).
    Add(String),
}

/// Outils qui modifient un fichier, et leur champ de chemin.
fn file_of(tool: &str, input: &Value) -> Option<String> {
    let key = match tool {
        "Edit" | "MultiEdit" | "Write" => "file_path",
        "NotebookEdit" => "notebook_path",
        _ => return None,
    };
    input.get(key).and_then(Value::as_str).map(str::to_string).filter(|p| !p.is_empty())
}

/// Action pour un évènement de hook. `exists` : le fichier existe-t-il sur le disque ?
pub fn action(event: &str, tool: &str, tool_input: &Value, exists: impl Fn(&str) -> bool) -> Option<Action> {
    let path = file_of(tool, tool_input)?;
    match event {
        "PreToolUse" if exists(&path) => Some(Action::Edit(path)),
        "PostToolUse" if matches!(tool, "Write" | "NotebookEdit") && exists(&path) => Some(Action::Add(path)),
        _ => None,
    }
}

/// Messages p4 qui ne sont pas des erreurs à montrer : fichier hors du workspace, déjà ouvert
/// (dans une autre changelist : on ne le déplace pas), déjà suivi.
pub(super) fn ignorable(message: &str) -> bool {
    let m = message.to_lowercase();
    [
        "not under client's root",
        "not in client view",
        "not on client",
        "already opened",
        "currently opened",
        "can't add existing file",
        "can't add (already opened",
        "ignored file can't be added",
    ]
    .iter()
    .any(|p| m.contains(p))
}

/// La changelist n'existe plus (soumise ou supprimée) ?
pub(super) fn change_gone(message: &str) -> bool {
    let m = message.to_lowercase();
    m.contains("unknown") && m.contains("change") || m.contains("submitted") || m.contains("already committed") || m.contains("doesn't exist")
}

/// Titre de la conversation pour la description de la changelist : début du premier message de
/// l'utilisateur dans le `.jsonl`.
fn conversation_title(transcript: Option<&str>, session_id: &str) -> String {
    let fallback = || format!("conversation {}", session_id.chars().take(8).collect::<String>());
    let Some(text) = transcript.and_then(|p| std::fs::read_to_string(p).ok()) else { return fallback() };
    for line in text.lines() {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        if v.get("type").and_then(Value::as_str) != Some("user") || v.get("isMeta").and_then(Value::as_bool) == Some(true) {
            continue;
        }
        let content = &v["message"]["content"];
        let s = match content {
            Value::String(s) => s.clone(),
            Value::Array(parts) => parts.iter().find(|p| p["type"] == "text").and_then(|p| p["text"].as_str()).unwrap_or("").to_string(),
            _ => String::new(),
        };
        let s = s.trim();
        if s.is_empty() || s.starts_with('<') {
            continue;
        }
        let one_line = s.split_whitespace().collect::<Vec<_>>().join(" ");
        let mut title: String = one_line.chars().take(60).collect();
        if one_line.chars().count() > 60 {
            title.push('…');
        }
        return title;
    }
    fallback()
}

/// Entrée d'un hook utile ici.
#[derive(Deserialize, Default)]
struct HookInput {
    session_id: Option<String>,
    hook_event_name: Option<String>,
    tool_name: Option<String>,
    #[serde(default)]
    tool_input: Value,
    cwd: Option<String>,
    transcript_path: Option<String>,
}

/// Gestionnaire de versions forcé dans les préférences du projet de `cwd`.
fn forced_kind(cwd: &str) -> Option<Kind> {
    super::project_pref(&crate::config::peek(&AppPaths::detect().config_file), cwd, |p| p.vcs)
}

/// Sous-commande `hook` : ouvre dans la changelist de conversation le fichier que l'agent
/// modifie, si le projet est en p4.
pub fn on_hook(input: &str, now: u64) {
    let Ok(h) = serde_json::from_str::<HookInput>(input) else { return };
    let (Some(session_id), Some(event), Some(tool), Some(cwd)) = (h.session_id, h.hook_event_name, h.tool_name, h.cwd) else { return };
    let Some(act) = action(&event, &tool, &h.tool_input, |p| Path::new(p).is_file()) else { return };
    let app_dir = AppPaths::detect().app_dir;
    // Hooks parallèles d'une même conversation (sous-agents) : un seul crée la changelist.
    let _lock = file(&app_dir, &session_id).and_then(|p| Lock::acquire(p.with_extension("lock")));
    run(&app_dir, &session_id, &cwd, h.transcript_path.as_deref(), act, now, |cwd| super::detect(Path::new(cwd), forced_kind(cwd)));
}

/// Verrou entre processus de hook (état d'une conversation, changelist d'un lot) : fichier
/// `.lock` créé en exclusif, supprimé à la fin. Un verrou de plus de 30 s est abandonné (hook tué).
pub struct Lock(PathBuf);

impl Lock {
    /// Attend le verrou au plus 15 s, ou le temps qui reste au hook ; au-delà, le hook continue sans (mieux vaut un doublon
    /// de changelist qu'un fichier non ouvert).
    pub fn acquire(path: PathBuf) -> Option<Self> {
        let _ = std::fs::create_dir_all(path.parent()?);
        let start = std::time::Instant::now();
        let max = std::time::Duration::from_secs(15);
        let max = super::time_left().map_or(max, |left| left.min(max));
        while start.elapsed() < max {
            match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(_) => return Some(Self(path)),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    let stale = std::fs::metadata(&path)
                        .and_then(|m| m.modified())
                        .is_ok_and(|t| t.elapsed().is_ok_and(|d| d > std::time::Duration::from_secs(30)));
                    if stale {
                        let _ = std::fs::remove_file(&path);
                    } else {
                        std::thread::sleep(std::time::Duration::from_millis(50));
                    }
                }
                Err(_) => return None,
            }
        }
        None
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Changelist où ouvrir un fichier : celle de la conversation, sinon une nouvelle, créée
/// seulement si le fichier va y entrer. `None` : rien à ouvrir.
fn change_for(
    current: Option<&str>,
    would_open: impl FnOnce() -> Result<bool, String>,
    create: impl FnOnce() -> Result<String, String>,
) -> Result<Option<String>, String> {
    match current {
        Some(c) => Ok(Some(c.to_string())),
        None if would_open()? => create().map(Some),
        None => Ok(None),
    }
}

/// Cœur de [`on_hook`], avec la détection injectée (tests).
pub(super) fn run(app_dir: &Path, session_id: &str, cwd: &str, transcript: Option<&str>, act: Action, now: u64, detect: impl Fn(&str) -> Result<Repo, String>) {
    let mut state = match load(app_dir, session_id) {
        Some(s) if s.cwd == cwd => s,
        previous => {
            let repo = match detect(cwd) {
                Ok(repo) => repo,
                Err(e) => {
                    // Pas de réponse à temps : l'erreur est signalée, mais rien n'est retenu du dossier
                    // (`cwd` vide ou celui d'avant), la prochaine modification redétectera.
                    let mut s = match previous {
                        Some(p) if p.kind == Kind::P4 => p,
                        // Hors p4, l'erreur ne serait jamais effacée au retour dans ce dossier : état
                        // neuf, mais le ticket reste le même.
                        p => {
                            let (lot, base) = p.map_or((None, None), |p| (p.lot, p.base));
                            ConvState { lot, base, ..ConvState::new("", &Repo::none(Path::new(""))) }
                        }
                    };
                    s.last_error = Some(VcsError { message: p4::raw_error(&e), at: now });
                    save(app_dir, session_id, &s);
                    return;
                }
            };
            let mut s = ConvState::new(cwd, &repo);
            // L'agent a changé de dossier : son ticket reste le même.
            if let Some(p) = previous.filter(|p| p.lot.is_some()) {
                (s.lot, s.base) = (p.lot, p.base);
            }
            save(app_dir, session_id, &s);
            s
        }
    };
    if state.kind != Kind::P4 {
        return;
    }
    let repo = state.repo();
    let (verb, path) = match &act {
        Action::Edit(p) => ("edit", p.as_str()),
        Action::Add(p) => ("add", p.as_str()),
    };
    // Ticket du Chantier : une autre conversation du lot peut créer la changelist au même moment.
    let _lot_lock = state.lot.as_ref().and_then(|l| ticket::lock_lot(app_dir, l));
    let description = state.description(transcript, session_id);
    let mut result = Err(String::new());
    for attempt in 0..2 {
        let current = state.current(app_dir);
        let created = current.is_none();
        let change = match change_for(
            current.as_deref(),
            || p4::would_open(&repo, verb, path),
            || p4::create_changelist(&repo, &description),
        ) {
            Ok(Some(c)) => c,
            Ok(None) => {
                result = Ok(());
                break;
            }
            Err(e) => {
                result = Err(e);
                break;
            }
        };
        if created {
            state.set_current(app_dir, Some(&change));
        }
        result = p4::open_file(&repo, verb, &change, path);
        // Le fichier n'y est finalement pas entré : pas de changelist vide.
        if created && p4::has_opened(&repo, &change) == Some(false) && p4::delete_changelist(&repo, &change).is_ok() {
            state.set_current(app_dir, None);
            break;
        }
        match &result {
            Err(e) if attempt == 0 && change_gone(e) => state.set_current(app_dir, None),
            _ => break,
        }
    }
    state.last_error = match result {
        Ok(()) => None,
        // Le serveur a répondu : rien à signaler.
        Err(e) if ignorable(&e) => None,
        Err(e) => Some(VcsError { message: e, at: now }),
    };
    save(app_dir, session_id, &state);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ID: &str = "123e4567-e89b-12d3-a456-426614174000";

    #[test]
    fn actions_per_tool() {
        let yes = |_: &str| true;
        let no = |_: &str| false;
        let input = json!({ "file_path": "C:/w/a.cpp" });
        assert_eq!(action("PreToolUse", "Edit", &input, yes), Some(Action::Edit("C:/w/a.cpp".into())));
        assert_eq!(action("PreToolUse", "Write", &input, no), None);
        assert_eq!(action("PreToolUse", "Write", &input, yes), Some(Action::Edit("C:/w/a.cpp".into())));
        assert_eq!(action("PostToolUse", "Write", &input, yes), Some(Action::Add("C:/w/a.cpp".into())));
        assert_eq!(action("PostToolUse", "Edit", &input, yes), None);
        assert_eq!(action("PreToolUse", "Read", &input, yes), None);
        assert_eq!(action("PreToolUse", "NotebookEdit", &json!({ "notebook_path": "n.ipynb" }), yes), Some(Action::Edit("n.ipynb".into())));
    }

    #[test]
    fn git_project_is_detected_once_and_left_alone() {
        let tmp = tempfile::tempdir().unwrap();
        let calls = std::cell::Cell::new(0);
        let detect = |cwd: &str| {
            calls.set(calls.get() + 1);
            Ok(Repo { kind: Kind::Git, root: cwd.into(), client: None, user: None })
        };
        run(tmp.path(), ID, "C:/w", None, Action::Edit("C:/w/a".into()), 1, detect);
        run(tmp.path(), ID, "C:/w", None, Action::Edit("C:/w/b".into()), 2, detect);
        assert_eq!(calls.get(), 1);
        let s = load(tmp.path(), ID).unwrap();
        assert_eq!(s.kind, Kind::Git);
        assert!(s.change.is_none());
        assert!(errors(tmp.path()).is_empty());
    }

    #[test]
    fn detection_timeout_is_not_kept() {
        let tmp = tempfile::tempdir().unwrap();
        let edit = |cwd: &str, at: u64, found: Result<Kind, String>| {
            run(tmp.path(), ID, cwd, None, Action::Edit("C:/w/a".into()), at, |cwd| found.clone().map(|kind| Repo { kind, root: cwd.into(), client: None, user: None }));
        };
        edit("C:/w", 1, Err("p4 info: stopped".into()));
        assert_eq!(errors(tmp.path()), vec![(ID.to_string(), VcsError { message: "p4 info: stopped".into(), at: 1 })]);
        // Redétecté à la modification suivante, et l'erreur disparaît.
        edit("C:/w", 2, Ok(Kind::Git));
        assert_eq!(load(tmp.path(), ID).unwrap().kind, Kind::Git);
        assert!(errors(tmp.path()).is_empty());
        // Autre dossier d'une conversation p4 : sa changelist reste connue.
        let p4 = Repo { kind: Kind::P4, root: "C:/w".into(), client: Some("ws".into()), user: None };
        save(tmp.path(), ID, &ConvState { change: Some("42".into()), ..ConvState::new("C:/w", &p4) });
        edit("C:/x", 3, Err("p4 info: stopped".into()));
        let s = load(tmp.path(), ID).unwrap();
        assert_eq!((s.cwd.as_str(), s.change.as_deref(), s.last_error.is_some()), ("C:/w", Some("42"), true));
        // Ticket passé par un dossier hors p4 : son lot et sa photo de départ survivent à l'échec.
        let lot = LotRef { key: "ws|c:/w|menu".into(), title: "Menu".into() };
        save(tmp.path(), ID, &ConvState { lot: Some(lot.clone()), base: Some(ID.into()), ..ConvState::new("C:/x", &Repo::none(Path::new("C:/x"))) });
        edit("C:/w", 4, Err("p4 info: stopped".into()));
        let s = load(tmp.path(), ID).unwrap();
        assert_eq!((s.lot.as_ref(), s.base.as_deref(), s.last_error.is_some()), (Some(&lot), Some(ID), true));
        edit("C:/w", 5, Ok(Kind::Git));
        let s = load(tmp.path(), ID).unwrap();
        assert_eq!((s.lot, s.base.as_deref(), s.last_error), (Some(lot), Some(ID), None));
    }

    #[test]
    fn changelist_created_only_for_a_file_that_enters_it() {
        let never = || -> Result<String, String> { panic!("changelist créée pour rien") };
        assert_eq!(change_for(None, || Ok(false), never), Ok(None));
        assert_eq!(change_for(None, || Err("not under client's root".into()), never), Err("not under client's root".into()));
        assert_eq!(change_for(None, || Ok(true), || Ok("42".into())), Ok(Some("42".into())));
        assert_eq!(change_for(Some("41"), || panic!("simulation inutile"), never), Ok(Some("41".into())));
    }

    #[test]
    fn adopt_replaces_stale_git_state() {
        let tmp = tempfile::tempdir().unwrap();
        let git = ConvState { kind: Kind::Git, ..ConvState::new("C:/w", &Repo::none(Path::new("C:/w"))) };
        save(tmp.path(), ID, &git);
        let repo = Repo { kind: Kind::P4, root: "C:/w".into(), client: Some("ws".into()), user: Some("u".into()) };
        adopt(tmp.path(), ID, "C:/w", &repo, "42");
        let s = load(tmp.path(), ID).unwrap();
        assert_eq!((s.kind, s.client.as_deref(), s.change.as_deref()), (Kind::P4, Some("ws"), Some("42")));
    }

    #[test]
    fn forget_and_errors() {
        let tmp = tempfile::tempdir().unwrap();
        let s = ConvState {
            cwd: "C:/w".into(),
            kind: Kind::P4,
            client: Some("ws".into()),
            user: None,
            change: Some("42".into()),
            lot: None,
            base: None,
            last_error: Some(VcsError { message: "session expired".into(), at: 5 }),
        };
        save(tmp.path(), ID, &s);
        assert_eq!(changelist_of(tmp.path(), ID).as_deref(), Some("42"));
        assert_eq!(errors(tmp.path()), vec![(ID.to_string(), VcsError { message: "session expired".into(), at: 5 })]);
        forget(tmp.path(), ID);
        assert_eq!(changelist_of(tmp.path(), ID), None);
        assert!(errors(tmp.path()).is_empty());
    }

    #[test]
    fn lot_changelist_is_shared_and_inherited() {
        const ID2: &str = "223e4567-e89b-12d3-a456-426614174000";
        let tmp = tempfile::tempdir().unwrap();
        let app = tmp.path();
        let repo = Repo { kind: Kind::P4, root: "C:/w".into(), client: Some("ws".into()), user: None };
        let lot = LotRef { key: "ws|c:/w|menu".into(), title: "Menu".into() };
        let s = ConvState { lot: Some(lot.clone()), base: Some(ID.into()), ..ConvState::new("C:/w", &repo) };
        save(app, ID, &s);
        ticket::set_lot_change(app, &lot, Some("42"));
        assert_eq!(changelist_of(app, ID).as_deref(), Some("42"));
        // Une changelist trouvée par les fichiers ne remplace pas celle du lot.
        adopt(app, ID, "C:/w", &repo, "7");
        assert_eq!(changelist_of(app, ID).as_deref(), Some("42"));
        inherit(app, ID, ID2);
        assert_eq!(load(app, ID2), Some(s));
        // Soumise depuis l'une : oubliée pour toutes.
        forget(app, ID2);
        assert_eq!(changelist_of(app, ID), None);
        assert_eq!(ticket::lot_change(app, &LotRef { key: "ws|c:/w|autre".into(), title: String::new() }), None);
    }

    /// Serveur simulé : la 42 a l'état `status`, une nouvelle changelist prend le numéro 50, et
    /// `reconcile` échoue si `fails`. Renvoie les commandes qui écrivent, dans l'ordre.
    fn serve_add(status: &'static str, fails: bool) -> std::rc::Rc<std::cell::RefCell<Vec<String>>> {
        let writes = std::rc::Rc::new(std::cell::RefCell::new(Vec::new()));
        let log = writes.clone();
        p4::fake::serve(move |args, stdin| {
            if args.contains("reconcile") || args == "change -i" || args.starts_with("change -d") {
                log.borrow_mut().push(args.to_string());
            }
            match args {
                "describe -s 42" => json!({"change": "42", "status": status}).to_string(),
                "change -o" => "Change:\tnew\n\nDescription:\n\t<enter description here>\n\nFiles:\n\t//d/x\t# edit\n".into(),
                "change -i" => {
                    assert!(stdin.contains("\t[Claude] ") && !stdin.contains("//d/x"), "{stdin}");
                    "Change 50 created.\n".into()
                }
                "-x - reconcile -c 42" | "-x - reconcile -c 50" => {
                    assert_eq!(stdin, "C:/w/a.txt");
                    if fails {
                        return json!({"data": "Your session has expired, please login again.\n", "severity": 3}).to_string();
                    }
                    json!({"depotFile": "//d/a.txt", "action": "edit"}).to_string()
                }
                "opened -m 1 -c 50" if fails => String::new(),
                "opened -m 1 -c 50" => json!({"depotFile": "//d/a.txt"}).to_string(),
                "change -d 50" => json!({"data": "Change 50 deleted.\n", "level": 0}).to_string(),
                _ => panic!("commande p4 inattendue : {args}"),
            }
        });
        writes
    }

    fn add_a(app: &Path) -> Result<(), String> {
        let repo = Repo { kind: Kind::P4, root: "C:/w".into(), client: Some("ws".into()), user: None };
        add_files(app, ID, "C:/w", &repo, None, &["C:/w/a.txt".into()])
    }

    fn p4_state(change: Option<&str>, lot: Option<LotRef>) -> ConvState {
        let repo = Repo { kind: Kind::P4, root: "C:/w".into(), client: Some("ws".into()), user: None };
        ConvState { change: change.map(str::to_string), lot, ..ConvState::new("C:/w", &repo) }
    }

    #[test]
    fn add_files_reuses_a_pending_changelist() {
        let tmp = tempfile::tempdir().unwrap();
        let writes = serve_add("pending", false);
        save(tmp.path(), ID, &p4_state(Some("42"), None));
        add_a(tmp.path()).unwrap();
        assert_eq!(*writes.borrow(), ["-x - reconcile -c 42"]);
        assert_eq!(changelist_of(tmp.path(), ID).as_deref(), Some("42"));
    }

    #[test]
    fn add_files_creates_a_missing_or_submitted_changelist() {
        for state in [None, Some(p4_state(None, None)), Some(p4_state(Some("42"), None))] {
            let tmp = tempfile::tempdir().unwrap();
            let writes = serve_add("submitted", false);
            if let Some(s) = &state {
                save(tmp.path(), ID, s);
            }
            add_a(tmp.path()).unwrap();
            assert_eq!(*writes.borrow(), ["change -i", "-x - reconcile -c 50"]);
            assert_eq!(load(tmp.path(), ID).unwrap().change.as_deref(), Some("50"));
        }
    }

    #[test]
    fn add_files_failure_leaves_no_empty_changelist() {
        let tmp = tempfile::tempdir().unwrap();
        let writes = serve_add("pending", true);
        let err = add_a(tmp.path()).unwrap_err();
        assert!(err.contains("session has expired"), "{err}");
        assert_eq!(*writes.borrow(), ["change -i", "-x - reconcile -c 50", "change -d 50"]);
        assert_eq!(changelist_of(tmp.path(), ID), None);
    }

    #[test]
    fn add_files_of_a_ticket_uses_the_lot_changelist() {
        let tmp = tempfile::tempdir().unwrap();
        serve_add("pending", false);
        let lot = LotRef { key: "ws|c:/w|menu".into(), title: "Menu".into() };
        save(tmp.path(), ID, &p4_state(None, Some(lot.clone())));
        add_a(tmp.path()).unwrap();
        assert_eq!(ticket::lot_change(tmp.path(), &lot).as_deref(), Some("50"));
        assert_eq!(load(tmp.path(), ID).unwrap().change, None);
    }

    #[test]
    fn edited_files_from_transcript() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join("t.jsonl");
        std::fs::write(
            &p,
            [
                r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit","input":{"file_path":"C:\\w\\a.cpp"}},{"type":"tool_use","name":"Read","input":{"file_path":"C:\\w\\r.cpp"}}]}}"#,
                r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Write","input":{"file_path":"C:\\w\\b.h"}}]}}"#,
                r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Edit","input":{"file_path":"C:\\w\\a.cpp"}}]}}"#,
            ]
            .join("\n"),
        )
        .unwrap();
        assert_eq!(edited_files(&p), vec!["C:\\w\\a.cpp".to_string(), "C:\\w\\b.h".to_string()]);
    }

    /// Conversation qui n'a modifié ses fichiers que par des commandes : sa changelist est celle des
    /// fichiers qu'elle a ouverts, pas celle d'un fichier cité par `p4 opened`.
    #[test]
    fn changelist_found_from_p4_commands() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join("t.jsonl");
        std::fs::write(
            &p,
            [
                r##"{"type":"user","message":{"content":[{"type":"tool_result","content":"//depot/other.md#1 - add change 7 (text)"}]}}"##,
                r##"{"type":"user","message":{"content":[{"type":"tool_result","content":"CL=42\n//depot/a.h#39 - opened for edit\r\n//depot/b.cpp#6 - opened for delete"}]}}"##,
                r##"{"type":"user","message":{"content":[{"type":"tool_result","content":[{"type":"text","text":"//depot/a.h#39 - opened for edit"}]}]}}"##,
            ]
            .join("\n"),
        )
        .unwrap();
        assert_eq!(opened_by_commands(&p), ["//depot/a.h", "//depot/b.cpp"]);

        p4::fake::serve(|args, stdin| {
            assert!(args.ends_with("opened"), "{args}");
            stdin.lines().map(|f| format!("{}\n", serde_json::json!({ "depotFile": f, "change": if f.contains("other") { "7" } else { "42" } }))).collect()
        });
        let repo = Repo { kind: Kind::P4, root: PathBuf::from("C:\\w"), client: None, user: None };
        assert_eq!(find(&repo, &p).as_deref(), Some("42"));
    }

    #[test]
    fn messages() {
        assert!(ignorable("//depot/x.cpp - can't add existing file"));
        assert!(ignorable("Path 'D:\\x' is not under client's root 'C:\\w'."));
        assert!(!ignorable("Your session has expired, please login again."));
        assert!(change_gone("Change 42 unknown."));
        assert!(change_gone("Change 42 has been submitted."));
        assert!(change_gone("Change 42 is already committed."));
        assert!(!change_gone("Your session has expired"));
    }

    #[test]
    fn title_from_transcript() {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().join("t.jsonl");
        std::fs::write(
            &p,
            [
                r#"{"type":"user","isMeta":true,"message":{"content":"meta"}}"#,
                r#"{"type":"user","message":{"content":"<command-name>/clear</command-name>"}}"#,
                r#"{"type":"user","message":{"content":[{"type":"text","text":"Corrige le   bug\ndu menu"}]}}"#,
            ]
            .join("\n"),
        )
        .unwrap();
        assert_eq!(conversation_title(p.to_str(), ID), "Corrige le bug du menu");
        assert_eq!(conversation_title(None, ID), "conversation 123e4567");
    }
}

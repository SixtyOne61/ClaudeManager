//! Côté hook (processus lancé par Claude Code, voir activity.rs) : photo du début de chaque tour
//! et consigne donnée à la création d'une conversation. Et la lecture, en fin de tour, des
//! fichiers que l'agent a modifiés depuis.
//!
//! `%APPDATA%\claude-manager\checks\<conversation>.json` ([`TurnStart`]) n'est écrit que si les
//! vérifications sont actives dans le projet, ou sans photo si elles restent à proposer. Un tour commence au premier évènement de l'agent
//! après une fin de tour ([`crate::activity::turn_over`]) : un message tapé pendant que l'agent
//! travaille ne remet pas la photo à zéro.

use super::{consigne, ProjectChecks};
use crate::activity::{turn_over, Activity, State};
use crate::config::{AppPaths, Config};
use crate::vcs;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

/// Date et taille d'un fichier (`None` : absent).
type Stamp = Option<(u64, u64)>;

/// État de l'arbre de travail git au début du tour.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Snapshot {
    repo: PathBuf,
    head: Option<String>,
    /// Fichiers déjà modifiés ou non suivis, relatifs à la racine du dépôt.
    files: BTreeMap<String, Stamp>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct TurnStart {
    /// ms depuis 1970.
    pub started_at: u64,
    /// Dossier de la conversation (son worktree s'il y en a un).
    pub root: String,
    pub transcript: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<Snapshot>,
    /// Conversation lancée par la file du Chantier, ou reviewer : jamais de vérification. Retenu
    /// même quand la file est vidée ou la review close.
    pub excluded: bool,
}

pub fn dir(app_dir: &Path) -> PathBuf {
    app_dir.join("checks")
}

fn file(app_dir: &Path, session_id: &str) -> Option<PathBuf> {
    crate::actions::validate_session_id(session_id).ok()?;
    Some(dir(app_dir).join(format!("{session_id}.json")))
}

pub fn load(app_dir: &Path, session_id: &str) -> Option<TurnStart> {
    serde_json::from_str(&std::fs::read_to_string(file(app_dir, session_id)?).ok()?).ok()
}

fn save(app_dir: &Path, session_id: &str, t: &TurnStart) {
    if let (Some(path), Ok(data)) = (file(app_dir, session_id), serde_json::to_vec(t)) {
        let _ = crate::fsutil::write_atomic(&path, &data);
    }
}

/// Conversation lancée par la file du Chantier (`queues.json`), ou reviewer d'une review.
pub fn is_excluded(app_dir: &Path, session_id: &str) -> bool {
    load(app_dir, session_id).is_some_and(|t| t.excluded)
        || in_queues(&crate::chantier_queue::load(app_dir), session_id)
        || crate::review::state::list(app_dir).iter().any(|r| r.reviewer_id == session_id)
}

fn in_queues(queues: &Value, session_id: &str) -> bool {
    queues
        .as_object()
        .into_iter()
        .flat_map(|q| q.values())
        .filter_map(|q| q["items"].as_array())
        .flatten()
        .any(|it| it["sessionId"] == session_id || it["review"]["reviewerId"] == session_id)
}

/// Hand off : la suite d'une conversation exclue l'est aussi.
pub fn inherit(app_dir: &Path, parent: &str, successor: &str) {
    if is_excluded(app_dir, parent) {
        save(app_dir, successor, &TurnStart { excluded: true, ..Default::default() });
    }
}

/// Dossier de la conversation : le worktree où se trouve l'agent, sinon le dossier de lancement
/// (`CLAUDE_PROJECT_DIR`), car `cwd` suit les `cd` de l'agent.
fn root_of(cwd: &str, project_dir: Option<&str>) -> String {
    match crate::worktrees::detect(cwd) {
        Some((_, w)) => w.path,
        None => crate::pty::normalize_dir(project_dir.filter(|d| !d.is_empty()).unwrap_or(cwd)),
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct HookInput {
    source: Option<String>,
    cwd: Option<String>,
    transcript_path: Option<PathBuf>,
}

/// Traite un hook, l'état de la conversation étant déjà écrit. `prev` : état d'avant. Renvoie ce
/// que le hook doit écrire sur sa sortie.
pub fn on_hook(input: &str, prev: Option<&Activity>, next: &Activity) -> Option<String> {
    let created = next.event == "SessionStart";
    if !created && !opens_turn(prev, next) {
        return None;
    }
    let h: HookInput = serde_json::from_str(input).ok()?;
    let root = root_of(h.cwd.as_deref()?, std::env::var("CLAUDE_PROJECT_DIR").ok().as_deref());
    let paths = AppPaths::detect();
    let cfg = crate::config::load(&paths.config_file);
    if created {
        return (h.source.as_deref() == Some("startup")).then(|| session_context(&paths.app_dir, &cfg, &next.session_id, &root)).flatten();
    }
    start_turn(&paths.app_dir, &cfg, &next.session_id, &root, h.transcript_path, turn_start_at(prev, next));
    None
}

fn opens_turn(prev: Option<&Activity>, next: &Activity) -> bool {
    next.state == State::Running && prev.is_none_or(turn_over)
}

/// Début du tour ouvert par `next` : la fin du précédent. L'heure du hook ne convient pas : un
/// tour ouvert par `PreToolUse` (réveil par une tâche de fond) a son premier appel d'outil daté
/// d'avant ce hook dans le `.jsonl`.
fn turn_start_at(prev: Option<&Activity>, next: &Activity) -> u64 {
    prev.map_or(next.at, |p| p.at)
}

/// Sortie du hook `SessionStart` : consigne à la conversation, si les vérifications sont actives.
fn session_context(app_dir: &Path, cfg: &Config, session_id: &str, root: &str) -> Option<String> {
    let mut checks = ProjectChecks::of(cfg, root)?;
    if is_excluded(app_dir, session_id) {
        save(app_dir, session_id, &TurnStart { excluded: true, ..Default::default() });
        return None;
    }
    // Une commande suspendue n'est pas lancée : ne pas l'annoncer.
    checks.items.retain(|c| super::drift::suspension(Path::new(root), c, &checks.refused, false).is_none());
    if checks.items.is_empty() {
        return None;
    }
    Some(json!({ "hookSpecificOutput": { "hookEventName": "SessionStart", "additionalContext": consigne(&checks) } }).to_string())
}

fn start_turn(app_dir: &Path, cfg: &Config, session_id: &str, root: &str, transcript: Option<PathBuf>, at: u64) {
    let active = ProjectChecks::of(cfg, root).is_some();
    if !active && !ProjectChecks::undecided(cfg, root) {
        // Réglage coupé depuis : la photo d'un ancien tour ne doit plus servir.
        if load(app_dir, session_id).is_some_and(|t| !t.excluded) {
            let _ = file(app_dir, session_id).map(std::fs::remove_file);
        }
        return;
    }
    let mut turn = TurnStart { started_at: at, root: root.to_string(), transcript, snapshot: None, excluded: is_excluded(app_dir, session_id) };
    // Écrit avant la photo : si git est trop lent et que Claude Code arrête le hook, il reste les
    // fichiers du `.jsonl`.
    save(app_dir, session_id, &turn);
    if !active {
        // Liste à proposer : les fichiers du `.jsonl` suffisent, sans lancer git à chaque tour.
        return;
    }
    let forced = vcs::project_pref(cfg, root, |p| p.vcs);
    if !turn.excluded && !matches!(forced, Some(vcs::Kind::P4 | vcs::Kind::None)) {
        turn.snapshot = snapshot(Path::new(root));
        if turn.snapshot.is_some() {
            save(app_dir, session_id, &turn);
        }
    }
}

fn stamp(repo: &Path, rel: &str) -> Stamp {
    crate::sessions::file_stamp(&repo.join(rel))
}

fn snapshot(root: &Path) -> Option<Snapshot> {
    let repo = vcs::git::detect(root)?.root;
    let files = vcs::git::dirty_paths(&repo).ok()?.into_iter().map(|p| (p.clone(), stamp(&repo, &p))).collect();
    Some(Snapshot { head: vcs::git::head_commit(&repo), files, repo })
}

/// Fichiers dont le contenu a changé depuis la photo (chemins complets), y compris commités ou
/// remis en état pendant le tour.
fn changed_since(before: &Snapshot) -> Vec<PathBuf> {
    let Some(now) = snapshot(&before.repo) else { return Vec::new() };
    let mut paths: BTreeSet<String> = before.files.keys().chain(now.files.keys()).cloned().collect();
    if let (Some(a), Some(b)) = (&before.head, &now.head) {
        if a != b {
            paths.extend(vcs::git::paths_between(&before.repo, a, b).unwrap_or_default());
        }
    }
    paths.into_iter().filter(|p| before.files.get(p).is_none_or(|s| *s != stamp(&before.repo, p))).map(|p| before.repo.join(p)).collect()
}

/// Fichiers modifiés par les outils d'édition depuis `since`, sous-agents compris (leurs fils
/// sont dans `<conversation>/subagents/`).
fn edited(transcript: &Path, since: u64) -> Vec<PathBuf> {
    let agents = std::fs::read_dir(transcript.with_extension("").join("subagents")).into_iter().flatten().flatten().map(|e| e.path());
    let recent = agents.filter(|p| p.extension().is_some_and(|x| x == "jsonl") && crate::sessions::file_stamp(p).is_some_and(|(m, _)| m >= since));
    std::iter::once(transcript.to_path_buf())
        .chain(recent)
        .flat_map(|t| vcs::changelist::edited_files_since(&t, since))
        .map(PathBuf::from)
        .collect()
}

impl TurnStart {
    /// Fichiers modifiés depuis le début du tour, relatifs au dossier de la conversation
    /// (séparateurs `/`). Ceux d'ailleurs, ou d'un worktree rangé dessous, ne comptent pas.
    pub fn changed_files(&self) -> Vec<String> {
        let root = self.root.replace('\\', "/");
        let mut paths = self.transcript.as_deref().map(|t| edited(t, self.started_at)).unwrap_or_default();
        paths.extend(self.snapshot.as_ref().map(changed_since).unwrap_or_default());
        let rel: BTreeSet<String> = paths
            .iter()
            .filter_map(|p| vcs::strip_dir_prefix(&p.to_string_lossy().replace('\\', "/"), root.trim_end_matches('/')).map(str::to_string))
            .filter(|p| !p.starts_with(".claude/worktrees/"))
            .collect();
        rel.into_iter().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::checks::Check;
    use crate::config::ProjectPrefs;
    use std::fs;

    /// Suite de hooks (évènement, champs en plus) à 10, 20, 30… : débuts de tour photographiés.
    fn turn_starts(steps: &[(&str, &str)]) -> Vec<u64> {
        let (mut prev, mut starts) = (None::<Activity>, Vec::new());
        for (i, (event, extra)) in steps.iter().enumerate() {
            let input = format!(r#"{{"session_id":"{ID}","cwd":"/p","hook_event_name":"{event}"{extra}}}"#);
            let a = crate::activity::activity_from_hook(&input, 10 * (i as u64 + 1)).unwrap();
            let next = crate::activity::next_activity(&input, prev.as_ref(), a);
            if opens_turn(prev.as_ref(), &next) {
                starts.push(turn_start_at(prev.as_ref(), &next));
            }
            prev = Some(next);
        }
        starts
    }

    #[test]
    fn compaction_does_not_open_a_turn() {
        let edit = r#","tool_name":"Edit","tool_input":{"file_path":"a.ts"}"#;
        let compact = r#","source":"compact""#;
        let turn = [("UserPromptSubmit", ""), ("PostToolUse", edit), ("SessionStart", compact), ("PreToolUse", edit), ("Stop", "")];
        assert_eq!(turn_starts(&turn), [10]);
        // `/compact` entre deux tours, ou reprise : le message suivant ouvre bien un tour.
        assert_eq!(turn_starts(&[("Stop", ""), ("SessionStart", compact), ("UserPromptSubmit", "")]), [20]);
        assert_eq!(turn_starts(&[("PreToolUse", edit), ("SessionStart", r#","source":"resume""#), ("UserPromptSubmit", "")]), [10, 20]);
    }

    #[test]
    fn turn_opened_by_a_tool_starts_at_the_previous_end() {
        let edit = r#","tool_name":"Edit","tool_input":{"file_path":"a.ts"}"#;
        assert_eq!(turn_starts(&[("Stop", ""), ("PreToolUse", edit), ("PostToolUse", edit)]), [10]);
    }

    const ID: &str = "123e4567-e89b-12d3-a456-426614174000";
    const ID2: &str = "223e4567-e89b-12d3-a456-426614174000";

    fn git(dir: &Path, args: &[&str]) {
        let out = vcs::run("git", args, dir, None).unwrap();
        assert!(out.ok, "git {args:?}: {}", out.raw());
    }

    fn repo() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        git(d, &["init", "-q", "-b", "main"]);
        for (k, v) in [("user.email", "t@t"), ("user.name", "t"), ("core.autocrlf", "false")] {
            git(d, &["config", k, v]);
        }
        for f in ["a.ts", "b.ts", "c.ts", "é.ts"] {
            fs::write(d.join(f), "un\n").unwrap();
        }
        git(d, &["add", "-A"]);
        git(d, &["commit", "-q", "-m", "init"]);
        tmp
    }

    fn config(root: &Path, enabled: bool) -> Config {
        let check = Check { command: "npm test".into(), dir: String::new(), patterns: vec!["*.ts".into()], validated: true, ..Default::default() };
        let prefs = ProjectPrefs { checks: ProjectChecks { enabled, items: vec![check], ..Default::default() }, ..Default::default() };
        let mut cfg = Config::default();
        cfg.projects.insert(crate::sessions::encode_project_path(&root.to_string_lossy()), prefs);
        cfg
    }

    #[test]
    fn git_changes_limited_to_the_turn() {
        let tmp = repo();
        let d = tmp.path();
        // Déjà modifiés avant le tour.
        fs::write(d.join("a.ts"), "avant le tour\n").unwrap();
        fs::write(d.join("b.ts"), "avant\n").unwrap();
        fs::write(d.join("new-before.ts"), "x\n").unwrap();
        let turn = TurnStart { started_at: 1, root: d.to_string_lossy().into(), snapshot: snapshot(d), ..Default::default() };
        assert_eq!(turn.changed_files(), Vec::<String>::new());
        // Pendant le tour, par le shell : modification, suppression, création, commit de tout.
        fs::write(d.join("b.ts"), "pendant le tour\n").unwrap();
        fs::remove_file(d.join("c.ts")).unwrap();
        fs::write(d.join("é.ts"), "deux\n").unwrap();
        fs::write(d.join("new.ts"), "x\n").unwrap();
        assert_eq!(turn.changed_files(), ["b.ts", "c.ts", "new.ts", "é.ts"]);
        git(d, &["add", "-A"]);
        git(d, &["commit", "-q", "-m", "tour"]);
        assert_eq!(turn.changed_files(), ["b.ts", "c.ts", "new.ts", "é.ts"]);
    }

    #[test]
    fn transcript_edits_limited_to_the_turn_and_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("p");
        let t = tmp.path().join("s.jsonl");
        let line = |at: &str, file: &Path| {
            json!({"type": "assistant", "timestamp": at, "message": {"content": [{"type": "tool_use", "name": "Edit", "input": {"file_path": file}}]}}).to_string()
        };
        let text = [
            line("2026-12-25T10:00:00.000Z", &root.join("old.ts")),
            line("2026-12-25T10:05:00.000Z", &root.join("src").join("new.ts")),
            line("2026-12-25T10:05:01.000Z", &tmp.path().join("ailleurs.ts")),
            line("2026-12-25T10:05:02.000Z", &root.join(".claude").join("worktrees").join("w").join("x.ts")),
        ];
        fs::write(&t, text.join("\n")).unwrap();
        let agents = tmp.path().join("s").join("subagents");
        fs::create_dir_all(&agents).unwrap();
        fs::write(agents.join("agent-1.jsonl"), line("2026-12-25T10:06:00.000Z", &root.join("sub.ts"))).unwrap();
        let since = crate::messages::iso_ms("2026-12-25T10:04:00.000Z").unwrap();
        // Date du fichier du sous-agent : maintenant, donc comparée à un début de tour passé.
        let since = since.min(crate::fsutil::now_ms().saturating_sub(1000));
        let turn = TurnStart { started_at: since, root: root.to_string_lossy().into(), transcript: Some(t), ..Default::default() };
        let files = turn.changed_files();
        assert!(files.contains(&"src/new.ts".to_string()) && files.contains(&"sub.ts".to_string()), "{files:?}");
        assert!(!files.iter().any(|f| f.contains("ailleurs") || f.contains("worktrees")), "{files:?}");
        if since == crate::messages::iso_ms("2026-12-25T10:04:00.000Z").unwrap() {
            assert_eq!(files, ["src/new.ts", "sub.ts"]);
        }
    }

    #[test]
    fn turn_file_follows_the_setting() {
        let tmp = repo();
        let app = tempfile::tempdir().unwrap();
        let root = tmp.path().to_string_lossy().to_string();
        start_turn(app.path(), &config(tmp.path(), true), ID, &root, None, 42);
        let t = load(app.path(), ID).unwrap();
        assert!(t.started_at == 42 && t.snapshot.is_some() && !t.excluded);
        start_turn(app.path(), &config(tmp.path(), false), ID, &root, None, 43);
        assert_eq!(load(app.path(), ID), None);
        // Projet sans réglage : début du tour noté, sans photo, pour proposer une liste.
        start_turn(app.path(), &Config::default(), ID, &root, None, 44);
        let t = load(app.path(), ID).unwrap();
        assert!(t.started_at == 44 && t.snapshot.is_none() && !t.excluded);
        assert_eq!(session_context(app.path(), &Config::default(), ID, &root), None);
    }

    #[test]
    fn queue_and_reviewers_are_excluded_for_good() {
        let app = tempfile::tempdir().unwrap();
        let project = tempfile::tempdir().unwrap();
        let cfg = config(project.path(), true);
        let root = project.path().to_string_lossy().to_string();
        let out = session_context(app.path(), &cfg, ID, &root).unwrap();
        let v: Value = serde_json::from_str(&out).unwrap();
        assert_eq!(v["hookSpecificOutput"]["hookEventName"], "SessionStart");
        assert!(v["hookSpecificOutput"]["additionalContext"].as_str().unwrap().contains("`npm test`"));
        assert_eq!(session_context(app.path(), &config(project.path(), false), ID, &root), None);

        crate::chantier_queue::save(app.path(), &json!({"p": {"items": [{"sessionId": ID, "review": {"reviewerId": ID2}}]}})).unwrap();
        assert!(is_excluded(app.path(), ID2));
        assert_eq!(session_context(app.path(), &cfg, ID, &root), None);
        // File vidée : la conversation reste exclue, sa suite aussi.
        crate::chantier_queue::save(app.path(), &Value::Null).unwrap();
        assert!(is_excluded(app.path(), ID) && !is_excluded(app.path(), ID2));
        inherit(app.path(), ID, ID2);
        start_turn(app.path(), &cfg, ID2, &root, None, 1);
        assert!(load(app.path(), ID2).unwrap().excluded);

        let reviewer = "323e4567-e89b-12d3-a456-426614174000";
        let review = crate::review::state::Review { author_id: ID.into(), reviewer_id: reviewer.into(), ..Default::default() };
        crate::review::state::save(app.path(), &review).unwrap();
        assert!(is_excluded(app.path(), reviewer));
    }

    #[test]
    fn root_ignores_cd_but_follows_worktrees() {
        if cfg!(windows) {
            assert_eq!(root_of(r"C:\p\src-tauri", Some(r"c:\p\")), r"C:\p");
            assert_eq!(root_of(r"C:\p\.claude\worktrees\w\src", Some(r"C:\p")), r"C:\p\.claude\worktrees\w");
            assert_eq!(root_of(r"C:\p", None), r"C:\p");
        } else {
            assert_eq!(root_of("/p/src-tauri", Some("/p/")), "/p");
        }
    }
}

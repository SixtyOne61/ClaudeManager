//! État des conversations, suivi par des hooks de Claude Code.
//!
//! Le fichier d'état garde l'état brut ([`State`] + [`Kind`]) ; l'interface
//! (`src/activity.ts`, `activityDisplay`) en tire les quatre états affichés :
//!
//! | Hook                                           | State / Kind          | Affiché         |
//! |------------------------------------------------|-----------------------|-----------------|
//! | `UserPromptSubmit`                             | running / prompt      | en cours        |
//! | `PreToolUse`, `PostToolUse`                    | running / tool        | en cours        |
//! | `PermissionRequest` (AskUserQuestion)          | waiting / question    | action requise  |
//! | `PermissionRequest` (autre outil)              | waiting / permission  | action requise  |
//! | `Notification` permission_prompt               | waiting / permission  | action requise  |
//! | `Notification` elicitation_*, agent_needs_input| waiting / question    | action requise  |
//! | `StopFailure`                                  | waiting / error       | action requise  |
//! | `Stop`, `Notification` idle_prompt             | waiting / turn        | à toi           |
//! | `SessionStart`, lancement par l'app            | waiting / start       | à toi           |
//! | `SessionEnd`, terminal intégré arrêté          | ended / end, ou aucun | fermée          |
//!
//! # Fonctionnement
//!
//! - Chaque lancement de `claude` dans le terminal intégré reçoit `--settings <fichier>`
//!   ([`settings_args`]) : un fichier de réglages généré par l'app dans
//!   `%APPDATA%\claude-manager\hooks-settings.json`, qui ajoute des hooks à cette
//!   conversation seulement. Claude Code additionne les hooks de tous les niveaux de
//!   réglages : ceux de l'utilisateur continuent de fonctionner, et ses fichiers ne sont
//!   jamais modifiés. Le même fichier déclare aussi la ligne d'état qui relève les limites
//!   d'utilisation (voir limits.rs).
//! - Les hooks lancent l'exécutable de l'app lui-même : `claude-manager.exe hook`
//!   (forme « exec » : pas de shell, donc aucun souci de guillemets ni d'espaces dans le
//!   chemin). [`run_hook`] lit le JSON du hook sur l'entrée standard et écrit
//!   `%APPDATA%\claude-manager\state\<session_id>.json` ([`Activity`]), puis se termine
//!   toujours avec succès.
//! - L'app surveille ce dossier ([`start_watcher`]) et émet [`EVT_ACTIVITY`] vers
//!   l'interface. Une conversation dont le terminal intégré ne tourne pas est *fermée*,
//!   quoi que dise son fichier : l'évènement porte alors `activity: null`.
//! - `PermissionRequest` garde aussi un résumé de la demande ([`PermissionRequest`] :
//!   outil, paramètres raccourcis, identifiant de l'appel), repris par la `Notification`
//!   permission_prompt qui suit ([`carry_request`]) : l'interface l'affiche en carte dans la
//!   conversation (ADR 0008).
//! - Un travail lancé en arrière-plan pendant le tour (commande ou sous-agent en fond,
//!   `Monitor`, `ScheduleWakeup`, `CronCreate`) marque l'état ([`Activity::background`]) :
//!   l'agent « à toi » attend en fait ce travail, l'onglet n'est pas mis en veille.
//!
//! Pas de réseau, pas de port local.

use crate::config::AppPaths;
use crate::pty::PtyManager;
use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

/// Sous-commande de l'exécutable appelée par les hooks.
pub const HOOK_SUBCOMMAND: &str = "hook";
/// Évènement : l'état d'une conversation a changé ([`ActivityEvent`]).
pub const EVT_ACTIVITY: &str = "conversation-activity";
/// Nom du fichier de réglages passé à `claude --settings`.
const SETTINGS_FILE: &str = "hooks-settings.json";
/// Délai maximal d'un hook, en secondes (il dure normalement quelques millisecondes).
const HOOK_TIMEOUT_S: u32 = 10;

/// État affiché d'une conversation.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum State {
    /// L'agent travaille.
    Running,
    /// L'agent attend l'utilisateur (permission, question, fin de tour).
    Waiting,
    /// Le processus Claude Code de la conversation s'est arrêté.
    Ended,
}

/// Raison précise de l'état (l'interface de conversation s'en sert pour savoir quand faire
/// remonter le terminal).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    /// Un message vient d'être envoyé.
    Prompt,
    /// Un outil va s'exécuter ou vient de s'exécuter.
    Tool,
    /// Demande de permission (outil, plan…).
    Permission,
    /// Question posée à l'utilisateur (AskUserQuestion, formulaire MCP…).
    Question,
    /// Fin de tour : l'agent attend le prochain message.
    Turn,
    /// Tour interrompu par une erreur d'API.
    Error,
    /// Conversation qui vient de démarrer (ou d'être reprise).
    Start,
    /// Fin de la conversation (processus Claude Code arrêté).
    End,
}

/// Contenu d'un fichier `state\<session_id>.json`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub session_id: String,
    pub state: State,
    pub kind: Kind,
    /// Évènement de hook d'origine (`PreToolUse`, `Notification`…), ou `Launch` quand
    /// l'app vient de lancer `claude`.
    pub event: String,
    /// Précision : type de notification, nom de l'outil, type d'erreur ou raison de fin.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// Horodatage, en millisecondes depuis 1970.
    pub at: u64,
    /// Demande de permission en attente (hook `PermissionRequest`, gardée par la
    /// `Notification` permission_prompt qui suit) : de quoi l'afficher en carte dans la
    /// conversation (ADR 0008). Absente des fichiers d'avant les cartes de permission.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request: Option<PermissionRequest>,
    /// L'agent a lancé du travail en arrière-plan pendant ce tour (ou le dernier tour fini) :
    /// commande ou sous-agent en fond, `Monitor`, `ScheduleWakeup`, `CronCreate`. À la fin
    /// du tour, il attend ce travail et non le prochain message : l'onglet n'est pas mis en
    /// veille (src/sleep.ts). Voir [`carry_background`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub background: bool,
}

/// Résumé d'une demande de permission, lu dans l'entrée du hook `PermissionRequest`.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PermissionRequest {
    pub tool_name: String,
    /// Paramètres de l'outil, textes raccourcis ([`MAX_REQUEST_CHARS`] au total).
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub tool_input: Value,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tool_use_id: Option<String>,
    /// Un texte de `tool_input` a été raccourci.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
}

/// Nombre maximal de caractères gardés dans les textes de `tool_input` (tous ensemble).
const MAX_REQUEST_CHARS: usize = 20_000;

/// Copie de `v` dont les textes, pris dans l'ordre, ne dépassent pas `budget` caractères au
/// total (les suivants sont vidés). `cut` passe à vrai si un texte a été raccourci.
fn truncate_json(v: &Value, budget: &mut usize, cut: &mut bool) -> Value {
    match v {
        Value::String(s) => {
            let n = s.chars().count();
            if n <= *budget {
                *budget -= n;
                v.clone()
            } else {
                *cut = true;
                let kept: String = s.chars().take(*budget).collect();
                *budget = 0;
                Value::String(kept)
            }
        }
        Value::Array(a) => Value::Array(a.iter().map(|x| truncate_json(x, budget, cut)).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, x)| (k.clone(), truncate_json(x, budget, cut))).collect()),
        _ => v.clone(),
    }
}

impl PermissionRequest {
    fn from_hook(tool_name: &str, tool_input: Option<&Value>, tool_use_id: Option<String>) -> Self {
        let (mut budget, mut truncated) = (MAX_REQUEST_CHARS, false);
        let tool_input = tool_input.map_or(Value::Null, |v| truncate_json(v, &mut budget, &mut truncated));
        Self { tool_name: tool_name.to_string(), tool_input, tool_use_id, truncated }
    }
}

/// La `Notification` permission_prompt ne porte pas la demande : elle garde celle du
/// `PermissionRequest` qui l'a précédée (même conversation, toujours en attente). Si c'était
/// une question `AskUserQuestion`, la notification reste une question (carte de questions).
pub fn carry_request(prev: Option<&Activity>, mut next: Activity) -> Activity {
    if next.kind == Kind::Permission && next.request.is_none() {
        let waiting = |k: Kind| prev.filter(|p| p.session_id == next.session_id && p.state == State::Waiting && p.kind == k);
        if let Some(p) = waiting(Kind::Permission) {
            next.request = p.request.clone();
        } else if let Some(p) = waiting(Kind::Question).filter(|p| p.request.as_ref().is_some_and(|r| r.tool_name == "AskUserQuestion")) {
            next.request = p.request.clone();
            next.kind = Kind::Question;
        }
    }
    next
}

/// Appel d'outil qui laisse du travail tourner après la fin du tour : Claude Code réveille
/// l'agent quand ce travail se termine (ou à l'heure prévue).
fn launches_background(tool_name: &str, tool_input: Option<&Value>) -> bool {
    let flag = |key: &str| tool_input.and_then(|i| i.get(key)).is_some_and(|v| v == &json!(true) || v == &json!("true"));
    match tool_name {
        "Bash" | "PowerShell" | "Agent" | "Task" => flag("run_in_background"),
        "Monitor" | "CronCreate" => true,
        "ScheduleWakeup" => !flag("stop"),
        _ => false,
    }
}

/// Reporte [`Activity::background`] d'un hook au suivant. Un tour commence au premier
/// évènement de l'agent qui suit une fin de tour (`Stop`, `StopFailure`, lancement) : la
/// marque repart alors de zéro, et seul un nouveau lancement en arrière-plan la remet. Les
/// notifications (`idle_prompt`…) ne sont pas l'agent : elles gardent la marque telle quelle.
///
/// Limite connue : si l'utilisateur écrit pendant l'attente et que le tour qui suit ne
/// relance rien en arrière-plan, la marque tombe alors que l'ancien travail tourne encore.
pub fn carry_background(prev: Option<&Activity>, mut next: Activity) -> Activity {
    let prev = prev.filter(|p| p.session_id == next.session_id);
    let carried = match next.event.as_str() {
        "SessionStart" | "SessionEnd" => false,
        "Notification" => prev.is_some_and(|p| p.background),
        _ => prev.is_some_and(|p| p.background && !(p.state != State::Running && matches!(p.kind, Kind::Turn | Kind::Error | Kind::Start | Kind::End))),
    };
    next.background |= carried;
    next
}

/// Évènement envoyé à l'interface. `activity: None` : conversation fermée.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEvent {
    pub session_id: String,
    pub activity: Option<Activity>,
}

/// Champs utiles de l'entrée d'un hook (le reste est ignoré).
#[derive(Deserialize, Default)]
struct HookInput {
    session_id: Option<String>,
    hook_event_name: Option<String>,
    notification_type: Option<String>,
    tool_name: Option<String>,
    tool_input: Option<Value>,
    tool_use_id: Option<String>,
    error: Option<String>,
    reason: Option<String>,
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Traduit l'entrée JSON d'un hook en état. `None` : évènement sans effet sur l'état
/// (ou entrée illisible).
pub fn activity_from_hook(input: &str, at: u64) -> Option<Activity> {
    let h: HookInput = serde_json::from_str(input).ok()?;
    let session_id = h.session_id.filter(|id| crate::actions::validate_session_id(id).is_ok())?;
    let event = h.hook_event_name?;
    let background = event == "PostToolUse" && h.tool_name.as_deref().is_some_and(|n| launches_background(n, h.tool_input.as_ref()));
    let mut request = None;
    let (state, kind, detail) = match event.as_str() {
        "SessionStart" => (State::Waiting, Kind::Start, None),
        "UserPromptSubmit" => (State::Running, Kind::Prompt, None),
        // Après une permission accordée, PostToolUse remet la conversation « en cours ».
        "PreToolUse" | "PostToolUse" => (State::Running, Kind::Tool, h.tool_name),
        "PermissionRequest" => {
            let kind = if h.tool_name.as_deref() == Some("AskUserQuestion") { Kind::Question } else { Kind::Permission };
            if let Some(name) = h.tool_name.as_deref() {
                request = Some(PermissionRequest::from_hook(name, h.tool_input.as_ref(), h.tool_use_id.clone()));
            }
            (State::Waiting, kind, h.tool_name)
        }
        "Notification" => {
            let kind = match h.notification_type.as_deref()? {
                "permission_prompt" => Kind::Permission,
                "elicitation_dialog" | "elicitation_url_dialog" | "agent_needs_input" => Kind::Question,
                "idle_prompt" => Kind::Turn,
                _ => return None,
            };
            (State::Waiting, kind, h.notification_type)
        }
        "Stop" => (State::Waiting, Kind::Turn, None),
        "StopFailure" => (State::Waiting, Kind::Error, h.error),
        "SessionEnd" => (State::Ended, Kind::End, h.reason),
        _ => return None,
    };
    Some(Activity { session_id, state, kind, event, detail, at, request, background })
}

/// Types de notification suivis (filtre des hooks `Notification`, pour ne pas lancer
/// l'exécutable pour rien).
const NOTIFICATION_MATCHER: &str = "permission_prompt|idle_prompt|elicitation_dialog|elicitation_url_dialog|agent_needs_input";

/// Réglages passés à `claude --settings` : un hook par évènement suivi, qui lance
/// `<exe> hook` en forme « exec » (`args` présent : pas de shell, chaque argument est
/// transmis tel quel, le chemin n'a pas besoin de guillemets même avec des espaces).
/// `statusline` : ligne d'état qui relève les limites d'utilisation (voir limits.rs).
pub fn settings_json(exe: &Path, statusline: Option<serde_json::Value>) -> serde_json::Value {
    let handler = json!({
        "type": "command",
        "command": exe_for_hook(exe),
        "args": [HOOK_SUBCOMMAND],
        "timeout": HOOK_TIMEOUT_S,
    });
    let group = |matcher: Option<&str>| match matcher {
        Some(m) => json!([{ "matcher": m, "hooks": [handler.clone()] }]),
        None => json!([{ "hooks": [handler.clone()] }]),
    };
    let mut settings = json!({
        "hooks": {
            "SessionStart": group(None),
            "UserPromptSubmit": group(None),
            "PreToolUse": group(Some("*")),
            "PostToolUse": group(Some("*")),
            "PermissionRequest": group(Some("*")),
            "Notification": group(Some(NOTIFICATION_MATCHER)),
            "Stop": group(None),
            "StopFailure": group(None),
            "SessionEnd": group(None),
        }
    });
    if let Some(sl) = statusline {
        settings["statusLine"] = sl;
    }
    settings
}

/// Chemin de l'exécutable tel qu'écrit dans le hook : sans le préfixe `\\?\` que
/// `current_exe` peut renvoyer (mal compris par certains lanceurs).
pub fn exe_for_hook(exe: &Path) -> String {
    let s = exe.to_string_lossy();
    match s.strip_prefix(r"\\?\UNC\") {
        Some(rest) => format!(r"\\{rest}"),
        None => s.strip_prefix(r"\\?\").unwrap_or(&s).to_string(),
    }
}

pub fn state_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("state")
}

/// Écrit un fichier d'un coup (fichier temporaire puis renommage) : l'app ne lit jamais
/// un fichier à moitié écrit.
pub(crate) fn write_atomic(path: &Path, data: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension(format!("tmp-{}", std::process::id()));
    std::fs::write(&tmp, data)?;
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

pub fn write_activity(dir: &Path, a: &Activity) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let data = serde_json::to_vec(a).map_err(std::io::Error::other)?;
    write_atomic(&dir.join(format!("{}.json", a.session_id)), &data)
}

pub fn read_activity(dir: &Path, session_id: &str) -> Option<Activity> {
    crate::actions::validate_session_id(session_id).ok()?;
    let text = std::fs::read_to_string(dir.join(format!("{session_id}.json"))).ok()?;
    serde_json::from_str(&text).ok()
}

/// Sous-commande `hook` : lit l'entrée du hook et écrit l'état. Ne doit jamais bloquer
/// ni faire échouer Claude Code : toute erreur est ignorée (l'appelant sort avec 0).
pub fn run_hook() {
    let mut input = String::new();
    // Tout lire, même si seuls quelques champs servent : Claude Code écrit l'entrée en entier.
    if std::io::stdin().read_to_string(&mut input).is_err() {
        return;
    }
    if let Some(a) = activity_from_hook(&input, now_ms()) {
        let dir = state_dir(&AppPaths::detect().app_dir);
        let prev = read_activity(&dir, &a.session_id);
        let a = carry_background(prev.as_ref(), carry_request(prev.as_ref(), a));
        let _ = write_activity(&dir, &a);
    }
    // Changelist de conversation (p4) : ouvre le fichier que l'agent modifie.
    crate::vcs::changelist::on_hook(&input, now_ms());
}

/// Prépare un lancement de `claude` dans le terminal intégré : écrit le fichier de
/// réglages et renvoie les arguments à ajouter (`--settings <fichier>`). En cas d'échec,
/// rien n'est ajouté : la conversation se lance, sans suivi d'état.
pub fn settings_args() -> Vec<String> {
    let app_dir = AppPaths::detect().app_dir;
    let file = app_dir.join(SETTINGS_FILE);
    let written = std::env::current_exe().ok().and_then(|exe| {
        let statusline = crate::limits::statusline_settings(&exe, crate::limits::user_settings().as_ref());
        let text = serde_json::to_vec_pretty(&settings_json(&exe, statusline)).ok()?;
        std::fs::create_dir_all(&app_dir).ok()?;
        write_atomic(&file, &text).ok()
    });
    match written {
        Some(()) => vec!["--settings".into(), file.to_string_lossy().to_string()],
        None => Vec::new(),
    }
}

/// Appelé juste après le lancement de `claude` : état initial « à toi »
/// (question de confiance du dossier, ou attente du premier message), qui remplace un
/// éventuel état périmé d'un lancement précédent. Le hook `SessionStart` suivra.
pub fn on_launched(session_id: &str) {
    let a = Activity { session_id: session_id.into(), state: State::Waiting, kind: Kind::Start, event: "Launch".into(), detail: None, at: now_ms(), request: None, background: false };
    let _ = write_activity(&state_dir(&AppPaths::detect().app_dir), &a);
}

/// État effectif : `None` (fermée) si le terminal intégré ne tourne pas ou si la
/// session s'est terminée.
fn effective(app: &AppHandle, dir: &Path, session_id: &str) -> Option<Activity> {
    if !app.state::<PtyManager>().is_running(session_id) {
        return None;
    }
    read_activity(dir, session_id).filter(|a| a.state != State::Ended)
}

pub fn emit(app: &AppHandle, session_id: &str, activity: Option<Activity>) {
    let _ = app.emit(EVT_ACTIVITY, ActivityEvent { session_id: session_id.into(), activity });
}

/// Observe le dossier des états et émet [`EVT_ACTIVITY`] à chaque changement, sans délai.
pub fn start_watcher(app: AppHandle, app_dir: &Path) {
    let dir = state_dir(app_dir);
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        for p in &event.paths {
            if p.extension().is_some_and(|x| x == "json") {
                if let Some(stem) = p.file_stem() {
                    let _ = tx.send(stem.to_string_lossy().to_string());
                }
            }
        }
    });
    let Ok(mut watcher) = watcher else { return };
    if watcher.watch(&dir, RecursiveMode::NonRecursive).is_err() {
        return;
    }
    std::thread::spawn(move || {
        let _watcher = watcher;
        while let Ok(id) = rx.recv() {
            if crate::actions::validate_session_id(&id).is_err() || !app.state::<PtyManager>().is_running(&id) {
                continue;
            }
            let a = effective(&app, &dir, &id);
            emit(&app, &id, a);
        }
    });
}

/// États effectifs de toutes les conversations dont le terminal intégré tourne.
#[tauri::command]
pub fn activity_list(app: AppHandle) -> Vec<Activity> {
    let dir = state_dir(&AppPaths::detect().app_dir);
    let keys: Vec<String> = app.state::<PtyManager>().list().into_iter().filter(|p| p.running).map(|p| p.key).collect();
    keys.iter().filter_map(|k| effective(&app, &dir, k)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "28cde7fb-e61a-4bd9-a66f-10ba27d395a5";

    fn hook(event: &str, extra: &str) -> Option<Activity> {
        let input = format!(r#"{{"session_id":"{ID}","transcript_path":"C:\\x.jsonl","cwd":"C:\\p","hook_event_name":"{event}"{extra}}}"#);
        activity_from_hook(&input, 42)
    }

    fn sk(a: Option<Activity>) -> Option<(State, Kind, Option<String>)> {
        a.map(|a| (a.state, a.kind, a.detail))
    }

    #[test]
    fn parses_hook_payloads() {
        use Kind::*;
        use State::*;
        assert_eq!(sk(hook("SessionStart", r#","source":"resume""#)), Some((Waiting, Start, None)));
        assert_eq!(sk(hook("UserPromptSubmit", r#","prompt":"salut""#)), Some((Running, Prompt, None)));
        let pre = r#","tool_name":"Bash","tool_input":{"command":"npm test"},"tool_use_id":"t1""#;
        assert_eq!(sk(hook("PreToolUse", pre)), Some((Running, Tool, Some("Bash".into()))));
        assert_eq!(sk(hook("PostToolUse", pre)), Some((Running, Tool, Some("Bash".into()))));
        assert_eq!(sk(hook("PermissionRequest", r#","tool_name":"Edit""#)), Some((Waiting, Permission, Some("Edit".into()))));
        assert_eq!(sk(hook("PermissionRequest", r#","tool_name":"AskUserQuestion""#)), Some((Waiting, Question, Some("AskUserQuestion".into()))));
        let notif = |t: &str| hook("Notification", &format!(r#","message":"m","notification_type":"{t}""#));
        assert_eq!(sk(notif("permission_prompt")), Some((Waiting, Permission, Some("permission_prompt".into()))));
        assert_eq!(sk(notif("elicitation_dialog")), Some((Waiting, Question, Some("elicitation_dialog".into()))));
        assert_eq!(sk(notif("idle_prompt")), Some((Waiting, Turn, Some("idle_prompt".into()))));
        assert_eq!(notif("auth_success"), None);
        assert_eq!(hook("Notification", ""), None);
        assert_eq!(sk(hook("Stop", r#","stop_hook_active":false"#)), Some((Waiting, Turn, None)));
        assert_eq!(sk(hook("StopFailure", r#","error":"rate_limit""#)), Some((Waiting, Error, Some("rate_limit".into()))));
        assert_eq!(sk(hook("SessionEnd", r#","reason":"prompt_input_exit""#)), Some((Ended, End, Some("prompt_input_exit".into()))));
        assert_eq!(hook("SubagentStart", ""), None);

        let a = hook("Stop", "").unwrap();
        assert_eq!((a.session_id.as_str(), a.event.as_str(), a.at), (ID, "Stop", 42));
        // Entrées invalides : ignorées.
        assert_eq!(activity_from_hook("pas du json", 1), None);
        assert_eq!(activity_from_hook(r#"{"hook_event_name":"Stop"}"#, 1), None);
        assert_eq!(activity_from_hook(r#"{"session_id":"..\\..\\x","hook_event_name":"Stop"}"#, 1), None);
    }

    /// Parcours réel d'un tour : la permission accordée repasse « en cours », la fin de tour
    /// et la notification d'inactivité donnent « à toi » (waiting / turn), jamais une action requise.
    #[test]
    fn turn_sequence() {
        use Kind::*;
        use State::*;
        let bash = r#","tool_name":"Bash","tool_input":{"command":"npm test"}"#;
        let steps = [
            hook("UserPromptSubmit", r#","prompt":"lance les tests""#),
            hook("PreToolUse", bash),
            hook("PermissionRequest", bash),
            hook("Notification", r#","notification_type":"permission_prompt""#),
            // Permission accordée : l'outil s'exécute puis PostToolUse.
            hook("PostToolUse", bash),
            hook("Stop", ""),
            hook("Notification", r#","message":"Claude is waiting for your input","notification_type":"idle_prompt""#),
        ];
        let got: Vec<(State, Kind)> = steps.into_iter().map(|a| a.map(|a| (a.state, a.kind)).unwrap()).collect();
        assert_eq!(got, vec![(Running, Prompt), (Running, Tool), (Waiting, Permission), (Waiting, Permission), (Running, Tool), (Waiting, Turn), (Waiting, Turn)]);
        // idle_prompt n'est ni une permission ni une question.
        let idle = hook("Notification", r#","notification_type":"idle_prompt""#).unwrap();
        assert!(!matches!(idle.kind, Permission | Question | Error));
    }

    /// Enchaîne des hooks comme `run_hook` (l'état d'avant est relu à chaque fois) et renvoie
    /// la marque « travail en arrière-plan » après chacun.
    fn background_marks(steps: &[(&str, &str)]) -> Vec<bool> {
        let mut prev: Option<Activity> = None;
        steps
            .iter()
            .map(|(event, extra)| {
                let next = carry_background(prev.as_ref(), hook(event, extra).unwrap());
                let b = next.background;
                prev = Some(next);
                b
            })
            .collect()
    }

    #[test]
    fn detects_background_launches() {
        let post = |tool: &str, input: &str| hook("PostToolUse", &format!(r#","tool_name":"{tool}","tool_input":{input}"#)).unwrap().background;
        assert!(post("Bash", r#"{"command":"gh run watch","run_in_background":true}"#));
        assert!(post("PowerShell", r#"{"command":"x","run_in_background":true}"#));
        assert!(post("Agent", r#"{"prompt":"x","run_in_background":true}"#));
        assert!(post("Monitor", r#"{"command":"x"}"#));
        assert!(post("ScheduleWakeup", r#"{"delaySeconds":600}"#));
        assert!(post("CronCreate", r#"{"cron":"*/5 * * * *"}"#));
        assert!(!post("ScheduleWakeup", r#"{"stop":true}"#));
        assert!(!post("Bash", r#"{"command":"npm test"}"#));
        assert!(!post("Bash", r#"{"command":"npm test","run_in_background":false}"#));
        assert!(!post("Agent", r#"{"prompt":"x"}"#));
        assert!(!post("Read", r#"{"file_path":"x","run_in_background":true}"#));
        // Seul PostToolUse compte : l'outil a vraiment été lancé (pas refusé).
        assert!(!hook("PreToolUse", r#","tool_name":"Monitor","tool_input":{}"#).unwrap().background);
    }

    #[test]
    fn background_mark_lasts_until_a_turn_without_launch() {
        let bg = r#","tool_name":"Bash","tool_input":{"command":"gh run watch","run_in_background":true}"#;
        let read = r#","tool_name":"Read","tool_input":{"file_path":"x"}"#;
        let idle = r#","notification_type":"idle_prompt""#;
        let marks = background_marks(&[
            ("UserPromptSubmit", ""),
            ("PreToolUse", bg),
            ("PostToolUse", bg),
            ("PreToolUse", read),
            ("PostToolUse", read),
            // Fin de tour : l'agent attend la tâche de fond.
            ("Stop", ""),
            ("Notification", idle),
            // La tâche se termine : Claude Code réveille l'agent, qui répond sans rien relancer.
            ("PreToolUse", read),
            ("PostToolUse", read),
            ("Stop", ""),
        ]);
        assert_eq!(marks, vec![false, false, true, true, true, true, true, false, false, false]);
        // Réveil sans aucun outil : le Stop suivant ouvre un nouveau tour.
        assert_eq!(background_marks(&[("PostToolUse", bg), ("Stop", ""), ("Stop", "")]), vec![true, true, false]);
        // Une permission en cours de tour ne coupe pas le tour.
        let marks = background_marks(&[("PostToolUse", bg), ("PermissionRequest", read), ("Notification", r#","notification_type":"permission_prompt""#), ("PostToolUse", read), ("Stop", "")]);
        assert_eq!(marks, vec![true, true, true, true, true]);
        // Relance de la conversation : le travail de l'ancien processus est perdu.
        assert_eq!(background_marks(&[("PostToolUse", bg), ("Stop", ""), ("SessionStart", "")]), vec![true, true, false]);
    }

    #[test]
    fn state_file_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let a = hook("PermissionRequest", r#","tool_name":"Bash""#).unwrap();
        write_activity(dir.path(), &a).unwrap();
        let text = std::fs::read_to_string(dir.path().join(format!("{ID}.json"))).unwrap();
        let v: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v, json!({"sessionId": ID, "state": "waiting", "kind": "permission", "event": "PermissionRequest", "detail": "Bash", "at": 42, "request": {"toolName": "Bash"}}));
        assert_eq!(read_activity(dir.path(), ID), Some(a));
        // Réécriture : remplace le fichier, sans laisser de fichier temporaire.
        let b = hook("Stop", "").unwrap();
        write_activity(dir.path(), &b).unwrap();
        assert_eq!(read_activity(dir.path(), ID), Some(b));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        assert_eq!(read_activity(dir.path(), "../x"), None);
    }

    #[test]
    fn keeps_permission_request() {
        let input = r#","tool_name":"Bash","tool_input":{"command":"npm test","description":"Lance les tests"},"tool_use_id":"toolu_1","permission_suggestions":[]"#;
        let a = hook("PermissionRequest", input).unwrap();
        let r = a.request.clone().unwrap();
        assert_eq!(r.tool_name, "Bash");
        assert_eq!(r.tool_input, json!({"command": "npm test", "description": "Lance les tests"}));
        assert_eq!(r.tool_use_id.as_deref(), Some("toolu_1"));
        assert!(!r.truncated);
        // Sans tool_input ni tool_use_id (anciennes versions de Claude Code).
        let r = hook("PermissionRequest", r#","tool_name":"Edit""#).unwrap().request.unwrap();
        assert_eq!((r.tool_input, r.tool_use_id), (Value::Null, None));
        // Les autres hooks n'en ont pas.
        assert_eq!(hook("PreToolUse", input).unwrap().request, None);
        let notif = hook("Notification", r#","notification_type":"permission_prompt""#).unwrap();
        assert_eq!(notif.request, None);

        // La notification qui suit garde la demande ; un autre état la perd.
        let kept = carry_request(Some(&a), notif.clone());
        assert_eq!(kept.request, a.request);
        assert_eq!((kept.event.as_str(), kept.detail.as_deref()), ("Notification", Some("permission_prompt")));
        assert_eq!(carry_request(None, notif.clone()).request, None);
        assert_eq!(carry_request(Some(&a), hook("Stop", "").unwrap()).request, None);
        // Une demande déjà passée (outil lancé entre-temps) n'est pas reprise.
        let post = hook("PostToolUse", input).unwrap();
        assert_eq!(carry_request(Some(&post), notif.clone()).request, None);
        // Autre conversation : rien n'est repris.
        let mut other = a.clone();
        other.session_id = "0e1f2a3b-0000-4000-8000-000000000000".into();
        assert_eq!(carry_request(Some(&other), notif.clone()).request, None);

        // Question AskUserQuestion : la notification qui suit reste une question, avec ses questions.
        let ask = hook("PermissionRequest", r#","tool_name":"AskUserQuestion","tool_input":{"questions":[{"question":"Quel cadre ?","header":"Cadre","options":[{"label":"React","description":""}],"multiSelect":false}]}"#).unwrap();
        assert_eq!(ask.kind, Kind::Question);
        let kept = carry_request(Some(&ask), notif.clone());
        assert_eq!((kept.kind, kept.request.clone()), (Kind::Question, ask.request.clone()));
        // Autre question (formulaire MCP) : la notification reste une permission, sans demande.
        let elicit = hook("Notification", r#","notification_type":"elicitation_dialog""#).unwrap();
        let kept = carry_request(Some(&elicit), notif);
        assert_eq!((kept.kind, kept.request), (Kind::Permission, None));
    }

    #[test]
    fn truncates_long_request() {
        let long = "a".repeat(MAX_REQUEST_CHARS - 5);
        let input = format!(r#","tool_name":"Write","tool_input":{{"file_path":"C:\\p\\x.txt","content":"{long}","n":3,"edits":[{{"old_string":"0123456789"}}]}}"#);
        let r = hook("PermissionRequest", &input).unwrap().request.unwrap();
        assert!(r.truncated);
        let len = |v: &Value| v.as_str().unwrap().chars().count();
        let total = len(&r.tool_input["file_path"]) + len(&r.tool_input["content"]) + len(&r.tool_input["edits"][0]["old_string"]);
        assert_eq!(total, MAX_REQUEST_CHARS);
        assert_eq!(r.tool_input["n"], 3);
        // Caractères multi-octets : coupés sur un caractère entier.
        let (mut budget, mut cut) = (3, false);
        assert_eq!(truncate_json(&json!(["éàü€", "x"]), &mut budget, &mut cut), json!(["éàü", ""]));
        assert!(cut);
    }

    #[test]
    fn reads_old_and_new_state_files() {
        let dir = tempfile::tempdir().unwrap();
        // Fichier d'avant les cartes de permission : lu, sans demande.
        let old = format!(r#"{{"sessionId":"{ID}","state":"waiting","kind":"permission","event":"PermissionRequest","detail":"Bash","at":42}}"#);
        std::fs::write(dir.path().join(format!("{ID}.json")), old).unwrap();
        let a = read_activity(dir.path(), ID).unwrap();
        assert_eq!((a.kind, a.request), (Kind::Permission, None));
        // Avec la demande : relue à l'identique.
        let a = hook("PermissionRequest", r#","tool_name":"WebFetch","tool_input":{"url":"https://example.com","prompt":"Résume"},"tool_use_id":"t9""#).unwrap();
        write_activity(dir.path(), &a).unwrap();
        let v: Value = serde_json::from_str(&std::fs::read_to_string(dir.path().join(format!("{ID}.json"))).unwrap()).unwrap();
        assert_eq!(v["request"], json!({"toolName": "WebFetch", "toolInput": {"url": "https://example.com", "prompt": "Résume"}, "toolUseId": "t9"}));
        assert_eq!(read_activity(dir.path(), ID), Some(a));
    }

    #[test]
    fn generates_settings() {
        let exe = Path::new(r"C:\Program Files\Claude Manager\claude-manager.exe");
        let v = settings_json(exe, None);
        assert!(v.get("statusLine").is_none());
        let hooks = v["hooks"].as_object().unwrap();
        for ev in ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PermissionRequest", "Notification", "Stop", "StopFailure", "SessionEnd"] {
            let h = &hooks[ev][0]["hooks"][0];
            assert_eq!(h["type"], "command", "{ev}");
            // Forme exec : chemin brut (espaces compris, sans guillemets), argument à part.
            assert_eq!(h["command"], r"C:\Program Files\Claude Manager\claude-manager.exe", "{ev}");
            assert_eq!(h["args"], json!(["hook"]), "{ev}");
            assert_eq!(h["timeout"], 10);
        }
        assert_eq!(hooks.len(), 9);
        assert_eq!(hooks["PreToolUse"][0]["matcher"], "*");
        assert!(hooks["Stop"][0].get("matcher").is_none());
        assert_eq!(hooks["Notification"][0]["matcher"], NOTIFICATION_MATCHER);
        // Le JSON produit, relu, garde le chemin intact (échappement des barres obliques inverses).
        let text = serde_json::to_string(&v).unwrap();
        assert!(text.contains(r#""command":"C:\\Program Files\\Claude Manager\\claude-manager.exe""#));
        // Avec la ligne d'état des limites.
        let sl = crate::limits::statusline_settings(exe, None);
        let v = settings_json(exe, sl);
        assert_eq!(v["statusLine"], json!({"type": "command", "command": "claude-manager.exe statusline"}));
        assert_eq!(v["hooks"].as_object().unwrap().len(), 9);
    }

    #[test]
    fn exe_path_for_hook() {
        assert_eq!(exe_for_hook(Path::new(r"\\?\C:\a b\claude-manager.exe")), r"C:\a b\claude-manager.exe");
        assert_eq!(exe_for_hook(Path::new(r"\\?\UNC\srv\share\cm.exe")), r"\\srv\share\cm.exe");
        assert_eq!(exe_for_hook(Path::new(r"C:\dev\target\debug\claude-manager.exe")), r"C:\dev\target\debug\claude-manager.exe");
    }
}

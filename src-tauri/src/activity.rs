//! État des conversations, suivi par des hooks de Claude Code.
//!
//! Le fichier d'état garde l'état brut ([`State`] + [`Kind`]) ; l'interface
//! (`src/activity.ts`, `activityDisplay`) en tire les quatre états affichés :
//!
//! | Hook                                           | State / Kind          | Affiché         |
//! |------------------------------------------------|-----------------------|-----------------|
//! | `UserPromptSubmit`                             | running / prompt      | en cours        |
//! | `PreToolUse`, `PostToolUse`                    | running / tool        | en cours        |
//! | les mêmes, d'un autre outil que celui qui attend| inchangé (en attente) | action requise  |
//! | `PermissionRequest` (AskUserQuestion)          | waiting / question    | action requise  |
//! | `PermissionRequest` (autre outil)              | waiting / permission  | action requise  |
//! | `Notification` permission_prompt               | waiting / permission  | action requise  |
//! | `Notification` elicitation_*, agent_needs_input| waiting / question    | action requise  |
//! | `StopFailure`                                  | waiting / error       | action requise  |
//! | `Stop`, `Notification` idle_prompt             | waiting / turn        | à toi           |
//! | `SessionStart`, lancement par l'app            | waiting / start       | à toi           |
//! | `SessionStart` de compaction, en plein tour    | inchangé (en cours)   | en cours        |
//! | `SessionEnd`, terminal intégré arrêté          | ended / end, ou aucun | fermée          |
//! | interruption lue dans le `.jsonl` (Échap)      | waiting / turn        | à toi           |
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
//! - Pendant qu'une permission ou une question attend, les autres outils continuent (sous-agents,
//!   lectures en parallèle), et l'agent principal peut finir son tour avant ses sous-agents : leurs
//!   hooks n'effacent pas la demande ([`still_pending`]).
//! - Un travail lancé en arrière-plan pendant le tour (commande ou sous-agent en fond,
//!   `Monitor`, `ScheduleWakeup`, `CronCreate`) marque l'état ([`Activity::background`]) :
//!   l'agent « à toi » attend en fait ce travail, l'onglet n'est pas mis en veille. À la fin de
//!   chaque tour, `Stop` donne la liste de ce qui tourne encore : c'est elle qui fait foi.
//! - Claude Code ne lance pas `Stop` quand l'utilisateur interrompt le tour (Échap, bouton
//!   Arrêter) : l'état resterait « en cours ». L'app relit donc la fin du `.jsonl` à chaque
//!   changement ([`on_transcript_changed`]) : une ligne `[Request interrupted…]` plus récente
//!   que le dernier état le remplace par « à toi » (évènement `Interrupt`). Interrompu avant
//!   toute réponse, Claude Code n'écrit même pas cette ligne : l'interface lit alors l'écran
//!   du terminal et appelle [`activity_interrupted`] (voir src/interrupt.ts).
//!
//! Pas de réseau, pas de port local.

use crate::config::AppPaths;
use crate::fsutil::{now_ms, write_atomic};
use crate::pty::PtyManager;
use notify::{RecursiveMode, Watcher};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs::{File, TryLockError};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// Sous-commande de l'exécutable appelée par les hooks.
pub const HOOK_SUBCOMMAND: &str = "hook";
/// Évènement : l'état d'une conversation a changé ([`ActivityEvent`]).
pub const EVT_ACTIVITY: &str = "conversation-activity";
/// Nom du fichier de réglages passé à `claude --settings`.
const SETTINGS_FILE: &str = "hooks-settings.json";
/// Délai maximal d'un hook, en secondes (il dure normalement quelques millisecondes, un peu plus
/// au début et à la fin d'un tour, pour la photo).
const HOOK_TIMEOUT_S: u32 = 10;
/// Temps laissé aux commandes p4 d'un hook, depuis son lancement : de quoi les arrêter, libérer les
/// verrous et enregistrer l'erreur avant [`HOOK_TIMEOUT_S`].
const HOOK_P4_BUDGET: Duration = Duration::from_secs(7);

/// État affiché d'une conversation.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Running,
    Waiting,
    Ended,
}

/// Raison précise de l'état (l'interface de conversation s'en sert pour savoir quand faire
/// remonter le terminal).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Prompt,
    Tool,
    Permission,
    Question,
    Turn,
    Error,
    Start,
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
    /// Du travail lancé par l'agent tourne en arrière-plan : commande ou sous-agent en fond,
    /// `Monitor`, `ScheduleWakeup`, `CronCreate`. À la fin du tour, il attend ce travail et non le prochain message : l'onglet n'est pas mis en
    /// veille (src/sleep.ts). Voir [`carry_background`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub background: bool,
    /// [`Activity::background`] vient de la liste donnée par `Stop`, pas d'un appel d'outil vu
    /// passer : la marque reste alors d'un tour à l'autre, jusqu'au `Stop` suivant.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub background_listed: bool,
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
    /// Sous-agent qui demande (absent : l'agent principal).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_id: Option<String>,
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
    fn from_hook(tool_name: &str, tool_input: Option<&Value>, tool_use_id: Option<String>, agent_id: Option<String>) -> Self {
        let (mut budget, mut truncated) = (MAX_REQUEST_CHARS, false);
        let tool_input = tool_input.map_or(Value::Null, |v| truncate_json(v, &mut budget, &mut truncated));
        Self { tool_name: tool_name.to_string(), tool_input, tool_use_id, agent_id, truncated }
    }

    /// `h` parle de l'appel d'outil qui a fait cette demande. Claude Code 2.1.358 ne donne pas de
    /// `tool_use_id` à `PermissionRequest` : les paramètres sont alors comparés.
    fn is_call(&self, h: &HookInput) -> bool {
        if self.agent_id != h.agent_id || h.tool_name.as_deref() != Some(self.tool_name.as_str()) {
            return false;
        }
        match (&self.tool_use_id, &h.tool_use_id) {
            (Some(a), Some(b)) => a == b,
            // La réponse complète leurs paramètres (`answers`…).
            _ if matches!(self.tool_name.as_str(), "AskUserQuestion" | "ExitPlanMode") => true,
            _ => self.same_input(h.tool_input.as_ref()),
        }
    }

    fn same_input(&self, input: Option<&Value>) -> bool {
        Self::from_hook(&self.tool_name, input, None, None).tool_input == self.tool_input
    }

    /// `tail` (fin du `.jsonl` de l'agent qui demande) contient le résultat de l'appel, écrit après
    /// `since` (ms) : exécuté, en échec ou refusé. Un refus ne déclenche aucun hook.
    fn answered_in(&self, tail: &str, since: u64) -> bool {
        let mut calls = std::collections::HashSet::new();
        for line in tail.lines().filter(|l| l.contains("\"tool_use\"") || l.contains("\"tool_result\"")) {
            let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
            for b in v["message"]["content"].as_array().into_iter().flatten() {
                if b["type"] == "tool_use" && b["name"] == self.tool_name.as_str() {
                    let id = b["id"].as_str().unwrap_or_default();
                    if self.tool_use_id.as_deref().map_or_else(|| self.same_input(b.get("input")), |t| t == id) {
                        calls.insert(id.to_string());
                    }
                } else if b["type"] == "tool_result"
                    && b["tool_use_id"].as_str().is_some_and(|id| calls.contains(id))
                    && v["timestamp"].as_str().and_then(crate::messages::iso_ms).is_some_and(|at| at >= since)
                {
                    return true;
                }
            }
        }
        false
    }
}

/// Une permission ou une question attend la réponse de l'utilisateur.
fn is_pending(a: &Activity) -> bool {
    a.state == State::Waiting && matches!(a.kind, Kind::Permission | Kind::Question)
}

/// La demande de `prev` attend toujours après le hook `h` : il vient d'un autre outil, ou d'un
/// tour de l'agent principal qui finit ou reprend sans le sous-agent qui demande. Demande inconnue
/// (notification seule, formulaire MCP) : `false`, on ne sait pas quel outil l'a posée.
fn still_pending(prev: &Activity, h: &HookInput) -> bool {
    let Some(req) = prev.request.as_ref().filter(|_| is_pending(prev)) else { return false };
    let other = match h.hook_event_name.as_deref() {
        Some("PreToolUse") => true,
        Some("PostToolUse") => !req.is_call(h),
        // Fin d'un sous-agent, annoncée à l'agent principal : ce n'est pas l'utilisateur.
        Some("UserPromptSubmit") => h.prompt.as_deref().is_some_and(|p| p.trim_start().starts_with("<task-notification>")),
        // Rappel d'inactivité : ni une réponse, ni une fin de tour.
        Some("Notification") => h.notification_type.as_deref() == Some("idle_prompt"),
        Some("Stop") => req.agent_id.as_deref().is_some_and(|id| {
            h.background_tasks.as_ref().and_then(Value::as_array).is_some_and(|tasks| tasks.iter().any(|t| t["id"] == id))
        }),
        _ => false,
    };
    other && !answered(req, h, prev.at)
}

fn answered(req: &PermissionRequest, h: &HookInput, since: u64) -> bool {
    let Some(main) = &h.transcript_path else { return false };
    let file = match &req.agent_id {
        None => main.clone(),
        Some(id) if crate::subagents::valid_agent_id(id) => main.with_extension("").join("subagents").join(format!("agent-{id}.jsonl")),
        Some(_) => return false,
    };
    read_tail(&file, ANSWER_TAIL_BYTES).is_some_and(|tail| req.answered_in(&tail, since))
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

/// Le tour précédent est fini (ou la conversation vient d'être lancée) : l'évènement suivant de
/// l'agent ouvre un nouveau tour.
pub fn turn_over(a: &Activity) -> bool {
    a.state != State::Running && matches!(a.kind, Kind::Turn | Kind::Error | Kind::Start | Kind::End)
}

/// Travail encore en cours ou programmé d'après l'entrée du hook `Stop` (`background_tasks`,
/// `session_crons`). `None` si Claude Code ne donne pas ces listes (ancienne version).
fn listed_background(h: &HookInput) -> Option<bool> {
    let lists = [&h.background_tasks, &h.session_crons];
    let mut known = lists.iter().filter_map(|l| l.as_ref()?.as_array()).peekable();
    known.peek()?;
    Some(known.any(|l| !l.is_empty()))
}

/// État après un `Stop` : ses listes, quand il les donne, remplacent la marque déduite des
/// appels d'outils. Un travail lancé plusieurs tours plus tôt reste ainsi signalé.
fn apply_listed_background(input: &str, mut next: Activity) -> Activity {
    if next.event != "Stop" {
        return next;
    }
    if let Some(running) = serde_json::from_str(input).ok().and_then(|h| listed_background(&h)) {
        next.background = running;
        next.background_listed = running;
    }
    next
}

/// Reporte [`Activity::background`] d'un hook au suivant. Une marque donnée par `Stop`
/// ([`Activity::background_listed`]) reste jusqu'au `Stop` suivant, qui la confirme ou l'enlève
/// ([`apply_listed_background`]) : elle survit donc à un tour interrompu ou en erreur.
///
/// Sinon (ancienne version de Claude Code, ou travail lancé pendant ce tour), un tour commence
/// au premier évènement de l'agent qui suit une fin de tour (`Stop`, `StopFailure`, lancement) :
/// la marque repart alors de zéro, et seul un nouveau lancement en arrière-plan la remet. Les
/// notifications (`idle_prompt`…) ne sont pas l'agent : elles gardent la marque telle quelle.
pub fn carry_background(prev: Option<&Activity>, mut next: Activity) -> Activity {
    let prev = prev.filter(|p| p.session_id == next.session_id && p.background);
    let carried = match next.event.as_str() {
        "SessionStart" | "SessionEnd" => None,
        "Notification" => prev,
        _ => prev.filter(|p| p.background_listed || !turn_over(p)),
    };
    if let Some(p) = carried {
        next.background = true;
        next.background_listed = p.background_listed;
    }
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
    /// Sous-agent d'où vient l'évènement (absent : l'agent principal).
    agent_id: Option<String>,
    prompt: Option<String>,
    transcript_path: Option<PathBuf>,
    error: Option<String>,
    reason: Option<String>,
    background_tasks: Option<Value>,
    session_crons: Option<Value>,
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
                request = Some(PermissionRequest::from_hook(name, h.tool_input.as_ref(), h.tool_use_id.clone(), h.agent_id.clone()));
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
    Some(Activity { session_id, state, kind, event, detail, at, request, background, background_listed: false })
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

/// Attente maximale de [`lock`] : un hook ne doit pas retarder Claude Code.
const LOCK_TIMEOUT: Duration = Duration::from_secs(2);

/// Verrou sur l'état d'une conversation, de sa lecture à son écriture : les hooks de plusieurs
/// outils arrivent en même temps, chacun dans son processus. Rendu quand le fichier est fermé, donc
/// aussi si le processus est tué. `None` (délai dépassé, dossier illisible) : on continue sans.
fn lock(dir: &Path, session_id: &str) -> Option<File> {
    std::fs::create_dir_all(dir).ok()?;
    let file = File::options().create(true).truncate(false).write(true).open(dir.join(format!("{session_id}.lock"))).ok()?;
    let start = Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => return Some(file),
            Err(TryLockError::WouldBlock) if start.elapsed() < LOCK_TIMEOUT => std::thread::sleep(Duration::from_millis(5)),
            Err(_) => return None,
        }
    }
}

/// Fin du `.jsonl` relue pour y trouver une interruption (elle est écrite en dernier).
const TRANSCRIPT_TAIL_BYTES: u64 = 64 * 1024;
/// Fin du `.jsonl` relue pour y trouver la réponse à une demande : l'appel (fichier écrit en entier,
/// parfois) et son résultat doivent y tenir.
const ANSWER_TAIL_BYTES: u64 = 512 * 1024;

/// Horodatage (ms) de la dernière interruption du tour par l'utilisateur dans `tail` (fin
/// d'un `.jsonl`) : message utilisateur `[Request interrupted by user]` ou `[… for tool use]`
/// de la conversation principale (pas d'un sous-agent).
pub fn last_interrupt_ms(tail: &str) -> Option<u64> {
    tail.lines().rev().filter(|l| l.contains("[Request interrupted")).find_map(|l| {
        let v: Value = serde_json::from_str(l).ok()?;
        if v.get("type")? != "user" || v.get("isSidechain") == Some(&json!(true)) {
            return None;
        }
        let content = v.get("message")?.get("content")?;
        let interrupted = |s: &str| s.trim_start().starts_with("[Request interrupted");
        let is_interrupt = match content {
            Value::String(s) => interrupted(s),
            Value::Array(blocks) => blocks.iter().any(|b| b.get("type") == Some(&json!("text")) && b.get("text").and_then(Value::as_str).is_some_and(interrupted)),
            _ => false,
        };
        if !is_interrupt {
            return None;
        }
        crate::messages::iso_ms(v.get("timestamp")?.as_str()?)
    })
}

/// État après une interruption lue à `interrupted` (ms), ou `None` s'il ne change pas :
/// l'agent ne travaille plus et n'attend plus de réponse, il attend le prochain message.
/// Un état plus récent que l'interruption (nouveau message envoyé depuis) est gardé.
pub fn after_interrupt(prev: &Activity, interrupted: u64) -> Option<Activity> {
    let stale = match prev.state {
        State::Running => true,
        State::Waiting => matches!(prev.kind, Kind::Permission | Kind::Question),
        State::Ended => false,
    };
    if !stale || interrupted < prev.at {
        return None;
    }
    let next = Activity { session_id: prev.session_id.clone(), state: State::Waiting, kind: Kind::Turn, event: "Interrupt".into(), detail: None, at: interrupted, request: None, background: false, background_listed: false };
    Some(carry_background(Some(prev), next))
}

/// Appelé quand le `.jsonl` d'une conversation change : si le tour vient d'être interrompu,
/// écrit l'état « à toi » (le hook `Stop` ne vient pas dans ce cas). L'observateur des états
/// ([`start_watcher`]) l'envoie ensuite à l'interface.
pub fn on_transcript_changed(session_id: &str, transcript: &Path) {
    let dir = state_dir(&AppPaths::detect().app_dir);
    let Some(prev) = read_activity(&dir, session_id) else { return };
    if prev.state == State::Ended || (prev.state == State::Waiting && !matches!(prev.kind, Kind::Permission | Kind::Question)) {
        return;
    }
    let Some(tail) = read_tail(transcript, TRANSCRIPT_TAIL_BYTES) else { return };
    if let Some(at) = last_interrupt_ms(&tail) {
        interrupt(&dir, session_id, at);
    }
}

/// Écrit l'état d'un tour interrompu à `at`, sauf état plus récent ([`after_interrupt`]), et
/// photographie sa fin (aucun hook ne le fait), sans attendre git.
fn interrupt(dir: &Path, session_id: &str, at: u64) {
    let locked = lock(dir, session_id);
    let Some(next) = read_activity(dir, session_id).and_then(|prev| after_interrupt(&prev, at)) else { return };
    let _ = write_activity(dir, &next);
    drop(locked);
    let id = next.session_id;
    std::thread::spawn(move || crate::turn_photo::end(&AppPaths::detect().app_dir, &id));
}

/// Interruption lue à l'écran par l'interface (rien dans le `.jsonl`) ; `at` : moment de
/// l'Échap. Un état plus récent est gardé, comme dans [`on_transcript_changed`].
#[tauri::command]
pub fn activity_interrupted(session_id: String, at: u64) {
    if crate::actions::validate_session_id(&session_id).is_ok() {
        interrupt(&state_dir(&AppPaths::detect().app_dir), &session_id, at);
    }
}

/// Derniers `max` octets d'un fichier, sans la première ligne coupée.
fn read_tail(path: &Path, max: u64) -> Option<String> {
    use std::io::{Seek, SeekFrom};
    let mut f = std::fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    let start = len.saturating_sub(max);
    f.seek(SeekFrom::Start(start)).ok()?;
    let mut bytes = Vec::new();
    f.read_to_end(&mut bytes).ok()?;
    let text = String::from_utf8_lossy(&bytes).into_owned();
    Some(if start > 0 { text.split_once('\n').map_or(String::new(), |(_, rest)| rest.to_string()) } else { text })
}

/// Sous-commande `hook` : lit l'entrée du hook et écrit l'état. Ne doit jamais bloquer
/// ni faire échouer Claude Code : toute erreur est ignorée (l'appelant sort avec 0).
pub fn run_hook() {
    let start = Instant::now();
    let mut input = String::new();
    // Tout lire, même si seuls quelques champs servent : Claude Code écrit l'entrée en entier.
    if std::io::stdin().read_to_string(&mut input).is_err() {
        return;
    }
    if let Some((prev, a)) = record_hook(&state_dir(&AppPaths::detect().app_dir), &input, now_ms()) {
        // Photos de tour, et consigne des vérifications à la création. Seule
        // sortie du hook : Claude Code l'ajoute au contexte de la conversation.
        if let Some(out) = crate::checks::turn::on_hook(&input, prev.as_ref(), &a) {
            println!("{out}");
        }
    }
    // Changelist de conversation (p4) : ouvre le fichier que l'agent modifie.
    crate::vcs::set_budget(start, HOOK_P4_BUDGET);
    crate::vcs::changelist::on_hook(&input, now_ms());
}

/// Écrit l'état après le hook `input`. Renvoie l'état d'avant et le nouveau.
fn record_hook(dir: &Path, input: &str, at: u64) -> Option<(Option<Activity>, Activity)> {
    let a = activity_from_hook(input, at)?;
    let _locked = lock(dir, &a.session_id);
    let prev = read_activity(dir, &a.session_id);
    let next = next_activity(input, prev.as_ref(), a);
    let _ = write_activity(dir, &next);
    Some((prev, next))
}

/// État après le hook `input`, lu dans `a`, compte tenu de l'état d'avant.
///
/// Compaction automatique en plein tour (`SessionStart`, source `compact`) : l'agent continue,
/// la conversation reste « en cours » et le tour n'est pas fini. Une demande encore en attente
/// ([`still_pending`]) garde son état ; seule la marque « travail en arrière-plan » suit.
pub fn next_activity(input: &str, prev: Option<&Activity>, a: Activity) -> Activity {
    if a.event == "SessionStart" {
        let compact = serde_json::from_str::<Value>(input).is_ok_and(|v| v["source"] == "compact");
        if let Some(p) = prev.filter(|p| compact && (p.state == State::Running || is_pending(p))) {
            return Activity { at: a.at, ..p.clone() };
        }
    }
    let next = apply_listed_background(input, carry_background(prev, carry_request(prev, a)));
    let pending = prev.filter(|p| p.session_id == next.session_id && serde_json::from_str(input).is_ok_and(|h| still_pending(p, &h)));
    match pending {
        Some(p) => Activity { background: next.background, background_listed: next.background_listed, ..p.clone() },
        None => next,
    }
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
    let a = Activity { session_id: session_id.into(), state: State::Waiting, kind: Kind::Start, event: "Launch".into(), detail: None, at: now_ms(), request: None, background: false, background_listed: false };
    let dir = state_dir(&AppPaths::detect().app_dir);
    let _locked = lock(&dir, session_id);
    let _ = write_activity(&dir, &a);
}

/// État effectif d'une conversation dont le terminal intégré tourne (l'appelant le vérifie) :
/// `None` (fermée) si la session s'est terminée.
fn effective(dir: &Path, session_id: &str) -> Option<Activity> {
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
            let a = effective(&dir, &id);
            // L'état d'abord : l'interface doit connaître la fin du tour avant le résultat de ses
            // vérifications (la notification de fin de tour l'attend, src/notify.ts).
            emit(&app, &id, a.clone());
            if let Some(a) = &a {
                crate::checks::on_activity(&app, a);
            }
        }
    });
}

/// États effectifs de toutes les conversations dont le terminal intégré tourne.
#[tauri::command]
pub fn activity_list(app: AppHandle) -> Vec<Activity> {
    let dir = state_dir(&AppPaths::detect().app_dir);
    let keys: Vec<String> = app.state::<PtyManager>().list().into_iter().filter(|p| p.running).map(|p| p.key).collect();
    keys.iter().filter_map(|k| effective(&dir, k)).collect()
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
                let input = format!(r#"{{"session_id":"{ID}","hook_event_name":"{event}"{extra}}}"#);
                let next = next_activity(&input, prev.as_ref(), activity_from_hook(&input, 42).unwrap());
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
    fn stop_lists_running_background_work() {
        let bg = r#","tool_name":"Bash","tool_input":{"command":"gh run watch","run_in_background":true}"#;
        let read = r#","tool_name":"Read","tool_input":{"file_path":"x"}"#;
        let running = r#","background_tasks":[{"id":"b1","type":"shell","status":"running","description":"x","command":"gh run watch"}],"session_crons":[]"#;
        let cron = r#","background_tasks":[],"session_crons":[{"id":"c1","schedule":"*/5 * * * *","recurring":true,"prompt":"x"}]"#;
        let none = r#","background_tasks":[],"session_crons":[]"#;
        // L'utilisateur écrit pendant l'attente : la tâche tourne toujours, la marque reste.
        let marks = background_marks(&[
            ("PostToolUse", bg),
            ("Stop", running),
            ("UserPromptSubmit", ""),
            ("PostToolUse", read),
            ("Stop", running),
            ("Notification", r#","notification_type":"idle_prompt""#),
            // Tour en erreur : pas de liste, on garde ce que le dernier Stop a dit.
            ("UserPromptSubmit", ""),
            ("StopFailure", r#","error":"rate_limit""#),
            // La tâche est finie.
            ("PreToolUse", read),
            ("Stop", none),
            ("UserPromptSubmit", ""),
        ]);
        assert_eq!(marks, vec![true, true, true, true, true, true, true, true, true, false, false]);
        // Lancée et finie dans le même tour : plus rien à attendre.
        assert_eq!(background_marks(&[("PostToolUse", bg), ("Stop", none)]), vec![true, false]);
        // Réveil programmé, et travail que les appels d'outils n'ont pas montré.
        assert_eq!(background_marks(&[("UserPromptSubmit", ""), ("Stop", cron)]), vec![false, true]);
        // Relance de la conversation : le travail de l'ancien processus est perdu.
        assert_eq!(background_marks(&[("Stop", running), ("SessionStart", "")]), vec![true, false]);
    }

    #[test]
    fn reads_interrupt_in_transcript() {
        // Ligne réelle écrite par Claude Code 2.1 après Échap.
        let stop = r#"{"parentUuid":"d","isSidechain":false,"type":"user","message":{"role":"user","content":[{"type":"text","text":"[Request interrupted by user]"}]},"rowSource":"harness","uuid":"a","timestamp":"2026-12-17T22:16:16.190Z"}"#;
        let tool = r#"{"type":"user","message":{"role":"user","content":"[Request interrupted by user for tool use]"},"timestamp":"2026-12-17T22:16:17.000Z"}"#;
        let side = r#"{"type":"user","isSidechain":true,"message":{"role":"user","content":"[Request interrupted by user]"},"timestamp":"2026-12-17T22:16:18.000Z"}"#;
        let quoted = r#"{"type":"assistant","message":{"content":[{"type":"text","text":"[Request interrupted by user]"}]},"timestamp":"2026-12-17T22:16:19.000Z"}"#;
        let meta = r#"{"type":"mode","mode":"normal"}"#;
        let at = crate::messages::iso_ms("2026-12-17T22:16:16.190Z").unwrap();
        assert_eq!(last_interrupt_ms(&format!("{meta}\n{stop}\n{meta}\n")), Some(at));
        assert_eq!(last_interrupt_ms(&format!("{stop}\n{tool}\n{side}\n{quoted}")), Some(at + 810));
        assert_eq!(last_interrupt_ms(&format!("{side}\n{quoted}\n{meta}")), None);
        assert_eq!(last_interrupt_ms("{\"type\":\"user\",\"message\":{\"content\":\"[Request interr"), None);
    }

    #[test]
    fn interrupt_ends_the_turn() {
        let with = |event: &str, extra: &str, at: u64| activity_from_hook(&format!(r#"{{"session_id":"{ID}","hook_event_name":"{event}"{extra}}}"#), at).unwrap();
        let tool = r#","tool_name":"Bash","tool_input":{"command":"ls"}"#;
        // En cours, puis interruption : à toi.
        let next = after_interrupt(&with("PostToolUse", tool, 100), 150).unwrap();
        assert_eq!((next.state, next.kind, next.event.as_str(), next.at), (State::Waiting, Kind::Turn, "Interrupt", 150));
        // Permission refusée par Échap : plus d'action requise, plus de demande.
        let perm = with("PermissionRequest", tool, 100);
        let next = after_interrupt(&perm, 150).unwrap();
        assert_eq!((next.kind, next.request), (Kind::Turn, None));
        // Message envoyé après l'interruption : on garde « en cours ».
        assert_eq!(after_interrupt(&with("UserPromptSubmit", "", 200), 150), None);
        // Déjà « à toi », erreur ou terminée : rien à changer.
        assert_eq!(after_interrupt(&with("Stop", "", 100), 150), None);
        assert_eq!(after_interrupt(&with("StopFailure", r#","error":"x""#, 100), 150), None);
        assert_eq!(after_interrupt(&with("SessionEnd", "", 100), 150), None);
        // Travail en arrière-plan lancé pendant le tour : la marque reste.
        let bg = with("PostToolUse", r#","tool_name":"Bash","tool_input":{"command":"x","run_in_background":true}"#, 100);
        assert!(after_interrupt(&bg, 150).unwrap().background);
    }

    #[test]
    fn reads_transcript_tail() {
        let dir = std::env::temp_dir().join(format!("cm-tail-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let f = dir.join("t.jsonl");
        std::fs::write(&f, "première ligne longue\nb\nc\n").unwrap();
        assert_eq!(read_tail(&f, 1000).as_deref(), Some("première ligne longue\nb\nc\n"));
        assert_eq!(read_tail(&f, 5).as_deref(), Some("b\nc\n"));
        let _ = std::fs::remove_dir_all(&dir);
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

    /// Enchaîne des hooks comme `run_hook` et renvoie l'état après le dernier.
    fn after(steps: &[(&str, &str)]) -> Activity {
        let mut prev: Option<Activity> = None;
        for (event, extra) in steps {
            let input = format!(r#"{{"session_id":"{ID}","hook_event_name":"{event}"{extra}}}"#);
            prev = Some(next_activity(&input, prev.as_ref(), activity_from_hook(&input, 42).unwrap()));
        }
        prev.unwrap()
    }

    /// Hooks relevés avec Claude Code 2.1.358 : `PermissionRequest` sans `tool_use_id`.
    const ASK_WRITE: &str = r#","agent_id":"a1","tool_name":"Write","tool_input":{"file_path":"one.txt","content":"hello"}"#;
    const DONE_WRITE: &str = r#","agent_id":"a1","tool_name":"Write","tool_input":{"file_path":"one.txt","content":"hello"},"tool_use_id":"t1""#;
    const OTHER: &str = r#","agent_id":"a2","tool_name":"Bash","tool_input":{"command":"node slow.js 6"},"tool_use_id":"t2""#;
    const PROMPT_NOTIF: &str = r#","notification_type":"permission_prompt""#;

    #[test]
    fn other_tools_keep_the_pending_permission() {
        use Kind::*;
        let base = [("PreToolUse", DONE_WRITE), ("PermissionRequest", ASK_WRITE)];
        let kind = |more: &[(&str, &str)]| after(&[&base[..], more].concat()).kind;
        assert_eq!(kind(&[("PreToolUse", OTHER), ("PostToolUse", OTHER)]), Permission);
        assert_eq!(kind(&[("PreToolUse", OTHER), ("Notification", PROMPT_NOTIF), ("PostToolUse", OTHER)]), Permission);
        let kept = after(&[base[1], ("PostToolUse", OTHER)]);
        assert_eq!((kept.state, kept.event.as_str(), kept.request.unwrap().agent_id.as_deref()), (State::Waiting, "PermissionRequest", Some("a1")));
        // L'outil autorisé, lui, l'efface.
        assert_eq!(kind(&[("PostToolUse", OTHER), ("PostToolUse", DONE_WRITE)]), Tool);
        // Même outil et mêmes paramètres, mais d'un autre agent.
        assert_eq!(kind(&[("PostToolUse", &DONE_WRITE.replace("a1", "a3"))]), Permission);
        // Lecture en parallèle dans le même agent.
        let ask = r#","tool_name":"Read","tool_input":{"file_path":"C:/Windows/win.ini"}"#;
        let read = r#","tool_name":"Read","tool_input":{"file_path":"slow.js"},"tool_use_id":"r2""#;
        assert_eq!(after(&[("PermissionRequest", ask), ("PreToolUse", read), ("PostToolUse", read)]).kind, Permission);
        assert_eq!(after(&[("PermissionRequest", ask), ("PostToolUse", read), ("PostToolUse", ask)]).kind, Tool);
        // Un travail de fond lancé pendant l'attente reste signalé.
        let bg = r#","agent_id":"a2","tool_name":"Bash","tool_input":{"command":"x","run_in_background":true}"#;
        assert!(after(&[base[1], ("PostToolUse", bg)]).background);
        // Demande inconnue : comme avant, tout outil l'efface.
        assert_eq!(after(&[("Notification", PROMPT_NOTIF), ("PostToolUse", OTHER)]).kind, Tool);
    }

    /// Deux demandes : les boîtes passent dans l'ordre d'arrivée, la dernière demande reste.
    #[test]
    fn second_request_stays_after_the_first_answer() {
        let second = ASK_WRITE.replace("a1", "a2").replace("one", "two");
        let done = DONE_WRITE.replace("a1", "a2").replace("one", "two");
        let steps = [("PermissionRequest", ASK_WRITE), ("PermissionRequest", second.as_str()), ("PostToolUse", DONE_WRITE)];
        assert_eq!(after(&steps).kind, Kind::Permission);
        assert_eq!(after(&[&steps[..], &[("PostToolUse", done.as_str())]].concat()).kind, Kind::Tool);
    }

    #[test]
    fn question_waits_for_its_answer() {
        let ask = r#","tool_name":"AskUserQuestion","tool_input":{"questions":[{"question":"Quel cadre ?"}]}"#;
        let done = r#","tool_name":"AskUserQuestion","tool_input":{"questions":[{"question":"Quel cadre ?"}],"answers":{"Quel cadre ?":"React"}},"tool_use_id":"q1""#;
        assert_eq!(after(&[("PermissionRequest", ask), ("PostToolUse", OTHER)]).kind, Kind::Question);
        assert_eq!(after(&[("PermissionRequest", ask), ("PostToolUse", OTHER), ("PostToolUse", done)]).kind, Kind::Tool);
    }

    #[test]
    fn turn_end_and_pending_permission() {
        use Kind::*;
        let stop = |ids: &str| format!(r#","background_tasks":[{ids}],"session_crons":[]"#);
        let (both, other) = (stop(r#"{"id":"a1"},{"id":"a2"}"#), stop(r#"{"id":"a2"}"#));
        let ask = ("PermissionRequest", ASK_WRITE);
        // L'agent principal a fini, pas le sous-agent qui demande.
        let kept = after(&[ask, ("Stop", &both)]);
        assert_eq!((kept.kind, kept.background), (Permission, true));
        let notified = r#","prompt":"<task-notification>\n<task-id>a2</task-id>""#;
        assert_eq!(after(&[ask, ("Stop", &both), ("UserPromptSubmit", notified)]).kind, Permission);
        let idle = ("Notification", r#","notification_type":"idle_prompt""#);
        assert_eq!(after(&[ask, ("Stop", &both), idle]).kind, Permission);
        assert_eq!(after(&[ask, ("Stop", &other), idle]).kind, Turn);
        // Le sous-agent ne tourne plus, ou versions sans liste.
        assert_eq!(after(&[ask, ("Stop", &other)]).kind, Turn);
        assert_eq!(after(&[ask, ("Stop", "")]).kind, Turn);
        // Demande de l'agent principal : sa fin de tour l'efface, comme un message de l'utilisateur.
        let main = ("PermissionRequest", r#","tool_name":"Bash","tool_input":{"command":"x"}"#);
        assert_eq!(after(&[main, ("Stop", &both)]).kind, Turn);
        assert_eq!(after(&[ask, ("UserPromptSubmit", r#","prompt":"continue""#)]).kind, Prompt);
        assert_eq!(after(&[ask, ("StopFailure", r#","error":"rate_limit""#)]).kind, Error);
        assert_eq!(after(&[ask, ("SessionEnd", "")]).kind, End);
        assert_eq!(after(&[ask, ("SessionStart", r#","source":"compact""#)]).kind, Permission);
    }

    /// Hooks simultanés : ceux d'un autre outil n'écrasent ni la demande, ni la réponse.
    #[test]
    fn simultaneous_hooks_do_not_overwrite_each_other() {
        let input = |event: &str, extra: &str| format!(r#"{{"session_id":"{ID}","hook_event_name":"{event}"{extra}}}"#);
        for _ in 0..10 {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path();
            let burst = |event: &str, extra: &str| {
                std::thread::scope(|s| {
                    for i in 0..6 {
                        let one = if i == 3 { input(event, extra) } else { input("PostToolUse", OTHER) };
                        s.spawn(move || record_hook(path, &one, 42).unwrap());
                    }
                });
                read_activity(dir.path(), ID).unwrap().kind
            };
            assert_eq!(burst("PermissionRequest", ASK_WRITE), Kind::Permission);
            assert_eq!(burst("PostToolUse", DONE_WRITE), Kind::Tool);
        }
    }

    #[test]
    fn a_held_lock_only_delays_the_hook() {
        let dir = tempfile::tempdir().unwrap();
        let held = lock(dir.path(), ID).unwrap();
        assert!(lock(dir.path(), ID).is_none());
        drop(held);
        assert!(lock(dir.path(), ID).is_some());
    }

    /// Refus : aucun hook, seul le résultat de l'appel dans le `.jsonl` de l'agent le dit.
    #[test]
    fn refusal_read_in_the_transcript() {
        let tmp = tempfile::tempdir().unwrap();
        let main = tmp.path().join("s.jsonl");
        let agents = tmp.path().join("s").join("subagents");
        std::fs::create_dir_all(&agents).unwrap();
        let call = |id: &str| format!(r#"{{"type":"assistant","message":{{"content":[{{"type":"tool_use","id":"{id}","name":"Write","input":{{"file_path":"one.txt","content":"hello"}}}}]}}}}"#);
        let result = |id: &str, at: &str| format!(r#"{{"type":"user","message":{{"content":[{{"type":"tool_result","is_error":true,"tool_use_id":"{id}","content":"denied"}}]}},"timestamp":"{at}"}}"#);
        let asked = crate::messages::iso_ms("2026-12-30T18:39:20.000Z").unwrap();
        let other = format!(r#","transcript_path":{}{OTHER}"#, json!(main));
        let kind = |agent: &str, lines: &[String]| {
            std::fs::write(agents.join("agent-a1.jsonl"), "").unwrap();
            std::fs::write(&main, "").unwrap();
            std::fs::write(if agent.is_empty() { main.clone() } else { agents.join("agent-a1.jsonl") }, lines.join("\n")).unwrap();
            let ask = if agent.is_empty() { ASK_WRITE.replace(r#""agent_id":"a1","#, "") } else { ASK_WRITE.to_string() };
            let input = |event: &str, extra: &str| format!(r#"{{"session_id":"{ID}","hook_event_name":"{event}"{extra}}}"#);
            let prev = activity_from_hook(&input("PermissionRequest", &ask), asked).unwrap();
            let next = input("PreToolUse", &other);
            next_activity(&next, Some(&prev), activity_from_hook(&next, asked + 9000).unwrap()).kind
        };
        let (before, later) = ("2026-12-30T18:39:10.000Z", "2026-12-30T18:39:30.639Z");
        for agent in ["a1", ""] {
            assert_eq!(kind(agent, &[call("t1")]), Kind::Permission);
            assert_eq!(kind(agent, &[call("t1"), result("t1", later)]), Kind::Tool);
            // Résultat d'un autre appel, ou d'un appel identique d'avant la demande.
            assert_eq!(kind(agent, &[call("t1"), result("t2", later)]), Kind::Permission);
            assert_eq!(kind(agent, &[call("t0"), result("t0", before), call("t1")]), Kind::Permission);
        }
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

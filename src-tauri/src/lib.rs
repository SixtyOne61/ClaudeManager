//! Claude Manager : backend Tauri.
//!
//! Commandes exposées à l'interface (voir `src/api.ts` côté front), entre autres :
//! lecture des projets et conversations, configuration, terminal intégré, lancement de
//! Claude, archives, Corbeille, hand off, hubs, recherche, suggestions, usage, langues,
//! messagerie, et les commandes des modules (Review, Skills, Chantier) et des
//! gestionnaires de versions.
//! Un observateur de fichiers émet l'évènement `sessions-changed` quand une conversation
//! apparaît, change ou disparaît.

mod activity;
mod archive_purge;
mod actions;
mod attachments;
mod auth;
mod changes;
mod changes_read;
mod changes_threads;
mod changes_triage;
mod changes_why;
mod chantier;
mod chantier_convention;
mod chantier_queue;
mod chantier_watch;
mod checks;
mod commands_list;
mod config;
mod context;
mod conversation;
mod crash_log;
mod drafts;
mod export;
mod files_list;
mod fsutil;
mod handoff;
mod hubs;
mod jsonl;
mod keep_awake;
mod languages;
mod limits;
mod mcp;
mod messages;
mod project_settings;
mod process;
mod pty;
mod review;
mod run;
mod scanner;
mod scheduled_tasks;
mod search;
mod sessions;
mod shell_env;
#[cfg(test)]
mod shared_rules;
mod skills;
mod subagents;
mod suggestions;
mod system_notify;
mod trash_command;
mod turn_photo;
mod ui_error;
mod usage;
mod vcs;
mod worktrees;

use actions::{SessionFiles, Terminal};
use config::{AppPaths, ArchiveEntry, Config, ConfigFile};
use notify::{RecursiveMode, Watcher};
use scanner::{ProjectInfo, Scanner};
use serde::Serialize;
use serde_json::json;
use ui_error::ui_err;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

struct AppState {
    paths: AppPaths,
    scanner: Scanner,
    config: Mutex<Config>,
    /// Enregistrement de `config`, refusé tant que le fichier n'a pu être ni lu ni copié.
    config_file: ConfigFile,
    /// Sérialise les déplacements de fichiers des archives (archivage, restauration,
    /// Corbeille), faits hors du verrou de `config` pour ne pas figer l'interface.
    archive_io: Mutex<()>,
    terminal: Terminal,
}

impl AppState {
    fn save_config(&self, cfg: &Config) -> Result<(), String> {
        self.config_file.save(cfg)
    }

    fn archived_entry(&self, session_id: &str) -> Option<ArchiveEntry> {
        self.config.lock().unwrap().archives.iter().find(|a| a.session_id == session_id).cloned()
    }
}

/// Une conversation sort des archives (restaurée, ou mise à la Corbeille) : elle quitte aussi
/// la liste de son projet ou hub archivé, qui revient avec elle si elle est `restored`.
fn leave_archives(cfg: &mut Config, session_id: &str, restored: bool) {
    cfg.archives.retain(|a| a.session_id != session_id);
    config::detach_from_archived_project(cfg, session_id, restored);
    hubs::detach_from_archived_hub(cfg, session_id, restored);
}

/// Erreur d'une conversation restée dans les archives à la restauration d'un projet ou d'un
/// hub : code `archives.restoreItemFailed`, avec le titre, le code de l'erreur d'origine
/// (`reason`) et ses paramètres. Une erreur non codée devient le paramètre `detail`.
fn restore_item_error(title: &str, e: &str) -> String {
    let coded = serde_json::from_str::<serde_json::Value>(e).ok().filter(|v| v.get("uiError").is_some());
    let mut params = match coded {
        Some(v) => {
            let mut p = v.get("params").and_then(|p| p.as_object()).cloned().unwrap_or_default();
            p.insert("reason".into(), v["uiError"].clone());
            p
        }
        None => json!({ "reason": "other", "detail": e }).as_object().cloned().unwrap_or_default(),
    };
    params.insert("title".into(), title.into());
    ui_err("archives.restoreItemFailed", serde_json::Value::Object(params))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScanResult {
    projects: Vec<ProjectInfo>,
    terminal: &'static str,
    claude_root: String,
    app_dir: String,
    /// Config modifiée par ce scan (conversations disparues, projet désarchivé…), sinon absente.
    config: Option<Config>,
}

/// Liste tous les projets et leurs conversations, et accorde la config au scan
/// (voir [`config::reconcile`]). Les projets connus de la configuration mais sans conversation
/// (créés depuis l'appli, ou dont toutes les conversations sont archivées) sont ajoutés avec
/// une liste vide.
#[tauri::command(async)]
fn scan(app: AppHandle, state: State<AppState>, ptys: State<pty::PtyManager>) -> ScanResult {
    let mut projects = scanner::with_no_project(state.scanner.scan(), &state.paths.no_project_dir);
    // Une nouvelle conversation lancée dans le terminal intégré n'a pas encore de fichier :
    // sa place dans une section est gardée tant que son terminal est ouvert.
    let open: Vec<String> = ptys.list().into_iter().map(|p| p.key).collect();
    let listed: Vec<(&str, Vec<&str>)> = projects.iter().map(|p| (p.key.as_str(), p.sessions.iter().map(|s| s.id.as_str()).collect())).collect();
    let root_found = state.scanner.root().is_dir();
    // Configuration illisible : celle en mémoire est vide, rien ne doit être oublié d'après elle.
    let (cfg, changed, readable) = {
        let mut cfg = state.config.lock().unwrap();
        let readable = state.config_file.check_writable().is_ok();
        let changed = readable && config::reconcile(&mut cfg, &listed, &open, root_found);
        if changed {
            let _ = state.save_config(&cfg);
        }
        (cfg.clone(), changed, readable)
    };
    if root_found && readable {
        let mut keep: HashSet<&str> = listed.iter().flat_map(|(_, ids)| ids.iter().copied()).collect();
        keep.extend(open.iter().map(String::as_str));
        keep.extend(cfg.archives.iter().map(|a| a.session_id.as_str()));
        purge_forgotten_conversations(&app, &state.paths.app_dir, &keep, &cfg.archives);
    }

    let found: HashSet<String> = projects.iter().map(|p| p.key.clone()).collect();
    let mut added = HashSet::new();
    for key in config::known_projects(&cfg) {
        if found.contains(&key) || !added.insert(key.clone()) {
            continue;
        }
        let path = cfg.projects.get(&key).and_then(|p| p.path.clone());
        projects.push(Scanner::make_project(key, path, Vec::new()));
    }

    // Pour les projets créés depuis l'appli, le chemin choisi fait foi.
    for p in projects.iter_mut().filter(|p| p.path.is_none()) {
        if let Some(path) = cfg.projects.get(&p.key).and_then(|x| x.path.clone()) {
            *p = Scanner::make_project(p.key.clone(), Some(path), std::mem::take(&mut p.sessions));
        }
    }

    ScanResult {
        projects,
        terminal: state.terminal.label(),
        claude_root: state.scanner.root().to_string_lossy().to_string(),
        app_dir: state.paths.app_dir.to_string_lossy().to_string(),
        config: changed.then_some(cfg),
    }
}

/// Dernière purge de [`purge_forgotten_conversations`] (ms), pour ne la faire qu'une fois par heure.
static LAST_PURGE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Oublie les conversations qui n'existent plus (ni sur le disque, ni ouvertes, ni archivées) :
/// leurs fichiers d'état, de contexte, de changelist, de début de tour, leur brouillon, leurs photos de tour
/// (inchangés depuis un jour) et leurs entrées en mémoire. Les conversations archivées n'ont plus
/// de photos : celles restées après un échec sont supprimées ici. Au plus une fois par heure.
fn purge_forgotten_conversations(app: &AppHandle, app_dir: &Path, keep: &HashSet<&str>, archives: &[ArchiveEntry]) {
    use std::sync::atomic::Ordering;
    let now = fsutil::now_ms();
    let last = LAST_PURGE.load(Ordering::Relaxed);
    if now.saturating_sub(last) < fsutil::DAY_MS / 24 || LAST_PURGE.compare_exchange(last, now, Ordering::Relaxed, Ordering::Relaxed).is_err() {
        return;
    }
    let kept = |id: &str| keep.contains(id);
    for dir in [activity::state_dir(app_dir), context::context_dir(app_dir), vcs::changelist::dir(app_dir), checks::turn::dir(app_dir), drafts::dir(app_dir)] {
        fsutil::remove_stale_session_files(&dir, kept, fsutil::DAY_MS);
    }
    turn_photo::purge(app_dir, kept, fsutil::DAY_MS);
    for a in archives {
        turn_photo::remove(app_dir, &a.session_id);
    }
    vcs::ticket::purge(app_dir);
    app.state::<context::ContextStore>().retain(kept, now.saturating_sub(fsutil::DAY_MS));
    app.state::<messages::MessageStore>().retain(kept);
}

/// Recherche plein texte dans les conversations d'un projet. Renvoie les ids trouvés.
/// Mêmes règles que la recherche globale (voir `search.rs`).
#[tauri::command(async)]
fn search_sessions(state: State<AppState>, project_key: String, query: String) -> Result<Vec<String>, String> {
    actions::validate_project_key(&project_key)?;
    let Some(q) = search::Query::new(&query) else {
        return Ok(Vec::new());
    };
    // Le projet et ses worktrees (dont les conversations sont rangées dans d'autres dossiers).
    let files: Vec<PathBuf> = worktrees::storage_keys(state.scanner.root(), &project_key)
        .iter()
        .flat_map(|k| std::fs::read_dir(state.scanner.root().join(k)).into_iter().flatten().flatten())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "jsonl"))
        .collect();
    // Au plus 8 threads, chacun sur un paquet de fichiers.
    let hits = Mutex::new(Vec::new());
    std::thread::scope(|s| {
        for chunk in files.chunks(files.len().div_ceil(8).max(1)) {
            let (hits, q) = (&hits, &q);
            s.spawn(move || {
                for f in chunk {
                    if search::file_matches(f, q)
                        && let Some(stem) = f.file_stem()
                    {
                        hits.lock().unwrap().push(stem.to_string_lossy().to_string());
                    }
                }
            });
        }
    });
    Ok(hits.into_inner().unwrap())
}

/// Lit la conversation affichée (interface de conversation) à partir de `offset` (octets)
/// et `line` (numéro de la ligne qui y commence) : seule la suite du fichier est relue à
/// chaque changement. Fichier pas encore créé : morceau vide avec `exists: false`.
#[tauri::command(async)]
fn conversation_read(state: State<AppState>, session_id: String, cwd: Option<String>, offset: u64, line: u32) -> Result<conversation::Chunk, String> {
    actions::validate_session_id(&session_id)?;
    Ok(match conversation::locate(state.scanner.root(), &session_id, cwd.as_deref()) {
        Some(path) => {
            // Résultats d'outils : aperçu seulement, le texte complet au dépliage.
            let mut chunk = conversation::read_chunk(&path, offset, line);
            conversation::preview_tool_results(&mut chunk.entries);
            chunk
        }
        None => conversation::Chunk::default(),
    })
}

/// Texte complet d'un résultat d'outil, demandé au dépliage (`conversation_read` n'en envoie
/// que l'aperçu) : la ligne est relue à `offset` (octets), sinon retrouvée par son numéro.
#[tauri::command(async)]
fn tool_result_read(state: State<AppState>, session_id: String, cwd: Option<String>, offset: u64, line: u32, tool_use_id: String) -> Result<String, String> {
    actions::validate_session_id(&session_id)?;
    conversation::locate(state.scanner.root(), &session_id, cwd.as_deref())
        .and_then(|path| conversation::read_tool_result(&path, offset, line, &tool_use_id))
        .ok_or_else(|| "tool result not found".to_string())
}

/// Fil du sous-agent lancé par l'appel `tool_use_id`, demandé au
/// dépliage de l'action `Task` / `Agent`, puis relu à chaque `conversation-changed` tant qu'il
/// tourne. Conversation ou fil introuvable : `found: false`.
#[tauri::command(async)]
fn subagent_read(state: State<AppState>, session_id: String, cwd: Option<String>, tool_use_id: String) -> Result<subagents::Subagent, String> {
    actions::validate_session_id(&session_id)?;
    Ok(conversation::locate(state.scanner.root(), &session_id, cwd.as_deref())
        .map(|path| subagents::read(&path, &tool_use_id))
        .unwrap_or_default())
}

/// Export Markdown d'une conversation : le `.jsonl` complet est
/// relu et converti (voir export.rs), puis écrit à `path`, choisi par l'utilisateur dans la
/// boîte d'enregistrement. `title` et `project` : tels qu'affichés ; la date vient du fichier.
#[tauri::command(async)]
fn conversation_export(
    state: State<AppState>,
    session_id: String,
    cwd: Option<String>,
    path: String,
    title: String,
    project: Option<String>,
    labels: export::Labels,
) -> Result<(), String> {
    actions::validate_session_id(&session_id)?;
    let file = conversation::locate(state.scanner.root(), &session_id, cwd.as_deref())
        .ok_or_else(|| ui_err("export.notFound", json!({})))?;
    let info = sessions::read_session(&file, "");
    let chunk = conversation::read_all(&file);
    let header = export::Header {
        title: &title,
        project: project.as_deref(),
        created_at: info.as_ref().and_then(|i| i.created_at.as_deref()),
        cwd: cwd.as_deref().or(info.as_ref().and_then(|i| i.cwd.as_deref())),
    };
    let md = export::to_markdown(&header, &chunk.entries, &labels);
    std::fs::write(&path, md).map_err(|e| ui_err("export.writeFailed", json!({ "path": path, "detail": e.to_string() })))
}

/// Aperçu d'un appel d'outil demandé (carte de permission, ADR 0008) : titre, précision et
/// différence de code, calculés comme pour la conversation.
#[tauri::command]
fn conversation_tool_preview(name: String, input: serde_json::Value) -> conversation::Entry {
    conversation::tool_preview(&name, &input)
}

/// Pièce jointe d'un message pour la visionneuse ; une image disparue est cherchée dans le
/// `.jsonl` de la conversation (voir `attachments::preview`).
#[tauri::command(async)]
fn attachment_preview(state: State<AppState>, path: String, session_id: Option<String>, cwd: Option<String>) -> attachments::Preview {
    let transcript = session_id
        .filter(|id| actions::validate_session_id(id).is_ok())
        .and_then(|id| conversation::locate(state.scanner.root(), &id, cwd.as_deref()));
    attachments::preview(&path, transcript.as_deref())
}

/// Brouillon de la zone de saisie d'une conversation (voir drafts.rs), s'il y en a un.
#[tauri::command(async)]
fn draft_read(state: State<AppState>, session_id: String) -> Result<Option<drafts::SavedDraft>, String> {
    actions::validate_session_id(&session_id)?;
    Ok(drafts::read(&state.paths.app_dir, &session_id))
}

/// Enregistre le brouillon d'une conversation ; vide, il est supprimé.
#[tauri::command(async)]
fn draft_write(state: State<AppState>, session_id: String, draft: drafts::Draft) -> Result<(), String> {
    actions::validate_session_id(&session_id)?;
    drafts::write(&state.paths.app_dir, &session_id, &draft).map_err(|e| e.to_string())
}

/// Ouvre une pièce jointe avec l'application par défaut de Windows.
#[tauri::command]
fn open_attachment(app: tauri::AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if !Path::new(&path).is_file() {
        return Err(ui_err("attachments.fileNotFound", json!({})));
    }
    app.opener().open_path(path, None::<&str>).map_err(|e| e.to_string())
}

/// Commandes `/…` proposées dans la zone de saisie pour une conversation : intégrées,
/// skills et commandes personnels, du projet (`cwd` et ses parents) et des plugins activés,
/// complétés par les skills que Claude Code a annoncés dans le `.jsonl` de la conversation.
#[tauri::command(async)]
fn list_slash_commands(
    state: State<AppState>,
    listings: State<commands_list::ListingCache>,
    cwd: Option<String>,
    session_id: Option<String>,
) -> Vec<commands_list::SlashEntry> {
    let root = state.scanner.root();
    let disk = commands_list::discover(claude_dir(&state), skills_cwd(&cwd));
    let listing = session_id
        .filter(|id| actions::validate_session_id(id).is_ok())
        .and_then(|id| conversation::locate(root, &id, cwd.as_deref()))
        .map(|path| listings.read(&path))
        .filter(|l| l.found);
    commands_list::merge(disk, listing.as_ref())
}

/// Dossier d'un projet pour la découverte des skills (absent ou disparu : `None`).
fn skills_cwd(cwd: &Option<String>) -> Option<&Path> {
    cwd.as_deref().filter(|c| !c.is_empty()).map(Path::new).filter(|p| p.is_dir())
}

/// Skills de l'écran Skills : personnels, du projet `cwd` et des plugins activés.
#[tauri::command(async)]
fn skill_files(state: State<AppState>, cwd: Option<String>) -> Vec<commands_list::SkillFile> {
    commands_list::list_files(claude_dir(&state), skills_cwd(&cwd))
}

/// Skill de cette liste qui a ce chemin ; tout autre chemin est refusé.
fn listed_skill(state: &AppState, cwd: &Option<String>, path: &str) -> Result<commands_list::SkillFile, String> {
    commands_list::find_file(claude_dir(state), skills_cwd(cwd), path).ok_or_else(|| ui_err("attachments.fileNotFound", json!({})))
}

/// Contenu d'un skill de la liste, sans son en-tête.
#[tauri::command(async)]
fn skill_file_read(state: State<AppState>, cwd: Option<String>, path: String) -> Result<String, String> {
    let file = listed_skill(&state, &cwd, &path)?;
    let text = std::fs::read_to_string(&file.path).map_err(|e| e.to_string())?;
    Ok(commands_list::body(&text).to_string())
}

/// Ouvre un skill de la liste avec l'application par défaut.
#[tauri::command(async)]
fn skill_file_open(app: tauri::AppHandle, state: State<AppState>, cwd: Option<String>, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let file = listed_skill(&state, &cwd, &path)?;
    app.opener().open_path(file.path, None::<&str>).map_err(|e| e.to_string())
}

/// Fichiers du dossier d'une conversation pour le menu `@…` de la zone de saisie : parcours
/// qui respecte `.gitignore`, limité, gardé quelques secondes (voir files_list.rs).
#[tauri::command(async)]
fn list_files(cache: State<files_list::FileListCache>, cwd: String) -> Result<files_list::FileList, String> {
    let dir = Path::new(&cwd);
    if cwd.is_empty() || !dir.is_dir() {
        return Err(ui_err("actions.folderNotFound", json!({ "path": cwd })));
    }
    Ok((*cache.get(dir)).clone())
}

/// Recherche dans le contenu de toutes les conversations, archives comprises.
/// Une nouvelle recherche interrompt la précédente.
#[tauri::command(async)]
fn search_all(state: State<AppState>, query: String) -> search::SearchResult {
    let projects = state.scanner.scan();
    let archives = state.config.lock().unwrap().archives.clone();
    let targets = search::targets(state.scanner.root(), &projects, &archives);
    search::search(&targets, &query)
}

/// Tableau de bord d'usage : jetons de la période `[day_starts[0], to[` (ms depuis 1970),
/// archives et sous-agents compris, rangés par jour local (`day_starts` : début de chacun).
#[tauri::command(async)]
fn usage_report(state: State<AppState>, cache: State<usage::UsageCache>, day_starts: Vec<u64>, to: u64) -> usage::UsageReport {
    let projects = state.scanner.scan();
    let archives = state.config.lock().unwrap().archives.clone();
    let known = usage::known_sessions(&projects, &archives);
    cache.report(state.scanner.root(), &archives, &known, &day_starts, to)
}

#[tauri::command]
fn get_config(state: State<AppState>) -> Config {
    state.config.lock().unwrap().clone()
}

/// Problème rencontré à la lecture de la configuration, à montrer (null : aucun).
#[tauri::command]
fn config_issue(state: State<AppState>) -> Option<config::LoadIssue> {
    state.config_file.issue()
}

/// « Réessayer » : relit la configuration qui n'a pu être ni lue ni copiée, et la renvoie.
#[tauri::command(async)]
fn config_retry(app: AppHandle, state: State<AppState>) -> Result<Config, String> {
    state.config_file.retry(&state.config)?;
    app.state::<archive_purge::PurgeWorker>().wake();
    emit_suggestions(&app);
    Ok(get_config(state))
}

/// Journal du dernier plantage de l'app, donné une seule fois (null : aucun plantage à signaler).
#[tauri::command]
fn crash_log_take(state: State<AppState>) -> Option<String> {
    crash_log::take_pending(&state.paths.app_dir)
}

/// Ouvre un journal de plantage avec l'application par défaut.
#[tauri::command]
fn crash_log_open(app: AppHandle, state: State<AppState>, name: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let path = crash_log::log_path(&state.paths.app_dir, &name).ok_or_else(|| ui_err("attachments.fileNotFound", json!({})))?;
    app.opener().open_path(path.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// Enregistre une modification de la configuration faite par l'interface : `cfg` est `base`
/// (dernière config que l'interface a reçue) modifiée, et seuls les champs changés sont
/// appliqués à la config courante (voir [`config::merge_edit`]) : une copie périmée n'écrase
/// pas ce que le backend a changé entre-temps. La liste des archives, les liens des hand off
/// et les hubs sont gérés par le backend : l'interface ne les change pas. Les suggestions
/// sont recalculées (réglages, « Ignorer »).
#[tauri::command]
fn save_config(app: AppHandle, state: State<AppState>, base: serde_json::Value, cfg: serde_json::Value) -> Result<Config, String> {
    let (saved, purge_changed) = {
        let mut current = state.config.lock().unwrap();
        let now = serde_json::to_value(&*current).map_err(|e| e.to_string())?;
        let mut next: Config = serde_json::from_value(config::merge_edit(&base, cfg, now)).map_err(|e| e.to_string())?;
        next.archives = current.archives.clone();
        next.handoff_links = current.handoff_links.clone();
        next.hubs = current.hubs.clone();
        next.version = config::CONFIG_VERSION;
        state.save_config(&next)?;
        let purge_changed = (current.archive_auto_trash, current.archive_trash_days) != (next.archive_auto_trash, next.archive_trash_days);
        *current = next.clone();
        (next, purge_changed)
    };
    if purge_changed {
        app.state::<archive_purge::PurgeWorker>().wake();
    }
    if !saved.modules.chantier.enabled {
        app.state::<chantier_watch::BoardWatches>().clear();
    }
    emit_suggestions(&app);
    Ok(saved)
}

/// Contexte de chaque conversation et suggestions à afficher (voir suggestions.rs).
fn suggestions_snapshot(app: &AppHandle) -> suggestions::Snapshot {
    let contexts = app.state::<context::ContextStore>().all();
    let exchanges = app.state::<messages::ExchangeTracker>().exchanges();
    let cfg = app.state::<AppState>().config.lock().unwrap().clone();
    let vcs_errors = vcs::changelist::errors(&app.state::<AppState>().paths.app_dir);
    let resumes = app.state::<suggestions::ResumeStore>().all();
    let proposals = app.state::<checks::ProposalStore>().all();
    suggestions::snapshot(&suggestions::Inputs { config: &cfg, contexts: &contexts, exchanges: &exchanges, vcs_errors: &vcs_errors, resumes: &resumes, proposals: &proposals })
}

/// Prend en compte des `.jsonl` qui ont changé pour la règle « hub » (voir
/// `messages::ExchangeTracker`) : seuls ces fichiers sont relus (et seulement leur suite), les
/// échanges ne sont recalculés que si un message est apparu, et les suggestions ne sont émises
/// que si les échanges ont changé.
fn update_exchanges(app: &AppHandle, files: &[(String, PathBuf)]) {
    let state = app.state::<AppState>();
    let root = state.scanner.root();
    let (changed, learnt) = app.state::<messages::ExchangeTracker>().update(
        &app.state::<messages::MessageStore>(),
        files,
        || messaging_directory_inner(&state),
        |id| conversation::locate(root, id, None).is_some(),
    );
    if !learnt.is_empty() {
        state.scanner.remember_names(&learnt);
    }
    if changed {
        emit_suggestions(app);
    }
}

/// Recalcule les suggestions et les émet vers l'interface ([`suggestions::EVT_SUGGESTIONS`]).
fn emit_suggestions(app: &AppHandle) {
    let _ = app.emit(suggestions::EVT_SUGGESTIONS, suggestions_snapshot(app));
}

/// Contexte de chaque conversation et suggestions actuelles (au chargement de l'interface).
#[tauri::command]
fn suggestions_list(app: AppHandle) -> suggestions::Snapshot {
    suggestions_snapshot(&app)
}

/// Enregistre un dossier comme projet (création depuis l'appli). Renvoie sa clé.
/// `language` : langue dans laquelle Claude répondra dans ce projet (rien = inchangée).
#[tauri::command]
fn add_project(state: State<AppState>, path: String, language: Option<String>) -> Result<String, String> {
    if state.paths.is_no_project(&path) {
        return Err(ui_err("projects.noProjectFolder", json!({})));
    }
    state.config_file.check_writable()?;
    let p = project_dir(&path)?;
    if let Some(lang) = language.as_deref().map(str::trim).filter(|l| !l.is_empty()) {
        project_settings::update_language(p, Some(lang))?;
    }
    let key = sessions::encode_project_path(&path);
    let mut cfg = state.config.lock().unwrap();
    cfg.projects.entry(key.clone()).or_default().path = Some(path);
    state.save_config(&cfg)?;
    Ok(key)
}

/// Dossier de projet existant, sinon erreur `projects.folderMissing`.
fn project_dir(path: &str) -> Result<&Path, String> {
    let p = Path::new(path);
    if !p.is_absolute() || !p.is_dir() {
        return Err(ui_err("projects.folderMissing", json!({ "path": path })));
    }
    Ok(p)
}

/// Langue dans laquelle Claude répond dans ce projet (null : non réglée).
#[tauri::command]
fn project_language(state: State<AppState>, path: String) -> Result<Option<String>, String> {
    state.paths.prepare_dir(&path);
    project_settings::language(project_dir(&path)?)
}

/// Fixe la langue dans laquelle Claude répond dans ce projet (null : la retire).
#[tauri::command]
fn set_project_language(state: State<AppState>, path: String, language: Option<String>) -> Result<(), String> {
    state.paths.prepare_dir(&path);
    project_settings::update_language(project_dir(&path)?, language.as_deref())
}

/// Ouvre un terminal dans `path` avec `claude`, ou `claude --resume <sessionId>`.
#[tauri::command]
fn launch_claude(state: State<AppState>, path: String, session_id: Option<String>) -> Result<(), String> {
    state.paths.prepare_dir(&path);
    actions::launch_claude(state.terminal, &path, session_id.as_deref())
}

/// Avant d'ouvrir une conversation dans le terminal intégré : erreur codée
/// `actions::ERR_ACTIVE` si son fichier a été modifié il y a moins de 2 minutes par un autre
/// programme (Claude Desktop, un autre terminal). `released_at` : moment (ms) où l'app a
/// fermé son propre terminal pour cette conversation, ses écritures ne comptent pas.
#[tauri::command(async)]
fn check_open_elsewhere(state: State<AppState>, project_key: String, session_id: String, released_at: Option<u64>) -> Result<(), String> {
    let files = SessionFiles::locate(state.scanner.root(), &project_key, &session_id)?;
    files.check_not_open_elsewhere(released_at)
}

#[tauri::command]
fn open_folder(state: State<AppState>, path: String) -> Result<(), String> {
    state.paths.prepare_dir(&path);
    actions::open_folder(&path)
}

/// Archive une conversation. Sans `force`, refuse une conversation modifiée il y a peu
/// (erreur codée `actions::ERR_ACTIVE`, que l'interface propose de forcer).
#[tauri::command(async)]
fn archive_session(state: State<AppState>, project_key: String, session_id: String, force: bool) -> Result<Config, String> {
    archive_one(&state, &project_key, &session_id, force)?;
    let cfg = state.config.lock().unwrap().clone();
    Ok(cfg)
}

/// Archive une conversation et l'enregistre dans la configuration (voir [`archive_session`]).
fn archive_one(state: &AppState, project_key: &str, session_id: &str, force: bool) -> Result<(), String> {
    let (project_key, session_id) = (project_key.to_string(), session_id.to_string());
    state.config_file.check_writable()?;
    let _io = state.archive_io.lock().unwrap();
    let files = SessionFiles::locate(state.scanner.root(), &project_key, &session_id)?;
    if !force {
        files.check_not_active()?;
    }
    let info = sessions::read_session(&files.file, &project_key);
    let project_path = info.as_ref().and_then(|i| i.cwd.clone());
    let entry = ArchiveEntry {
        session_id: session_id.clone(),
        project_key: project_key.clone(),
        project_path: project_path.clone(),
        title: info.as_ref().map(|i| i.title.clone()).unwrap_or_else(|| session_id.clone()),
        message_count: info.as_ref().map(|i| i.message_count).unwrap_or(0),
        updated_at: info.as_ref().and_then(|i| i.updated_at.clone()),
        ..Default::default()
    };
    let entry = actions::archive(&files, &state.paths.archive_dir, entry)?;
    turn_photo::remove(&state.paths.app_dir, &session_id);
    state.scanner.forget(&files.file);

    let mut cfg = state.config.lock().unwrap();
    // Mémorise le chemin du projet : il reste affiché même sans conversation restante.
    // Pour une conversation de worktree, c'est le projet parent qui est mémorisé.
    let (prefs_key, prefs_path) = match project_path.as_deref().and_then(worktrees::detect) {
        Some((parent, _)) => (worktrees::parent_key(&parent, cfg.projects.keys()), Some(parent)),
        None => (project_key, project_path),
    };
    let prefs = cfg.projects.entry(prefs_key).or_default();
    if prefs.path.is_none() {
        prefs.path = prefs_path;
    }
    cfg.archives.retain(|a| a.session_id != session_id);
    cfg.archives.push(entry);
    state.save_config(&cfg)
}

#[tauri::command(async)]
fn restore_archive(state: State<AppState>, session_id: String) -> Result<Config, String> {
    state.config_file.check_writable()?;
    let _io = state.archive_io.lock().unwrap();
    let entry = state.archived_entry(&session_id).ok_or_else(|| ui_err("archives.notFound", json!({})))?;
    actions::restore(&entry)?;
    let mut cfg = state.config.lock().unwrap();
    leave_archives(&mut cfg, &session_id, true);
    state.save_config(&cfg)?;
    Ok(cfg.clone())
}

/// Marque un projet comme archivé, une fois ses conversations archivées par l'interface
/// (une à une, avec la confirmation habituelle pour celles modifiées il y a peu).
/// `session_ids` : les conversations archivées avec lui, restaurées avec lui.
#[tauri::command]
fn mark_project_archived(state: State<AppState>, project_key: String, session_ids: Vec<String>) -> Result<Config, String> {
    actions::validate_project_key(&project_key)?;
    state.config_file.check_writable()?;
    let mut cfg = state.config.lock().unwrap();
    cfg.projects.entry(project_key).or_default().archived =
        Some(config::ProjectArchive { archived_at: fsutil::now_ms(), session_ids });
    state.save_config(&cfg)?;
    Ok(cfg.clone())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RestoreProjectResult {
    config: Config,
    restored: u32,
    /// Conversations restées dans les archives, avec la raison.
    errors: Vec<String>,
}

/// Restaure un projet archivé : remet en place les conversations archivées avec lui et le
/// fait revenir dans la barre latérale. Une conversation qui ne peut pas être restaurée
/// reste dans les archives (signalée dans `errors`), le projet revient quand même.
#[tauri::command(async)]
fn restore_project(app: AppHandle, project_key: String) -> Result<RestoreProjectResult, String> {
    let result = restore_project_inner(&app.state::<AppState>(), &project_key);
    emit_suggestions(&app);
    result
}

fn restore_project_inner(state: &AppState, project_key: &str) -> Result<RestoreProjectResult, String> {
    state.config_file.check_writable()?;
    let _io = state.archive_io.lock().unwrap();
    let ids = state
        .config
        .lock()
        .unwrap()
        .projects
        .get(project_key)
        .and_then(|p| p.archived.as_ref())
        .map(|a| a.session_ids.clone())
        .ok_or_else(|| ui_err("archives.projectNotArchived", json!({})))?;
    let (restored, errors) = restore_ids(state, &ids);
    let mut cfg = state.config.lock().unwrap();
    if let Some(p) = cfg.projects.get_mut(project_key) {
        p.archived = None;
    }
    state.save_config(&cfg)?;
    Ok(RestoreProjectResult { config: cfg.clone(), restored, errors })
}

/// Remet en place les conversations archivées `ids` (celles absentes des archives sont
/// ignorées). Chaque conversation restaurée sort des archives et fait revenir le projet et le
/// hub archivés avec elle. Renvoie le nombre de restaurées et les erreurs des autres.
/// L'appelant tient `archive_io` ; la config n'est verrouillée qu'entre deux déplacements.
fn restore_ids(state: &AppState, ids: &[String]) -> (u32, Vec<String>) {
    let (mut restored, mut errors) = (0, Vec::new());
    for id in ids {
        let Some(entry) = state.archived_entry(id) else { continue };
        match actions::restore(&entry) {
            Ok(()) => {
                leave_archives(&mut state.config.lock().unwrap(), id, true);
                restored += 1;
            }
            Err(e) => errors.push(restore_item_error(&entry.title, &e)),
        }
    }
    (restored, errors)
}

/// Envoie une conversation (fichier + dossier compagnon) dans la Corbeille Windows.
#[tauri::command(async)]
fn trash_session(state: State<AppState>, project_key: String, session_id: String, force: bool) -> Result<(), String> {
    let files = SessionFiles::locate(state.scanner.root(), &project_key, &session_id)?;
    if !force {
        files.check_not_active()?;
    }
    let mut paths = vec![files.file.clone()];
    paths.extend(files.dir.clone());
    actions::to_trash(&paths)?;
    turn_photo::remove(&state.paths.app_dir, &session_id);
    drafts::remove(&state.paths.app_dir, &session_id);
    state.scanner.forget(&files.file);
    Ok(())
}

/// Envoie une conversation archivée dans la Corbeille et la retire de la liste des archives.
#[tauri::command(async)]
fn trash_archive(state: State<AppState>, session_id: String) -> Result<Config, String> {
    state.config_file.check_writable()?;
    let _io = state.archive_io.lock().unwrap();
    if let Some(entry) = state.archived_entry(&session_id) {
        actions::trash_archive(&entry)?;
        drafts::remove(&state.paths.app_dir, &entry.session_id);
    }
    let mut cfg = state.config.lock().unwrap();
    leave_archives(&mut cfg, &session_id, false);
    state.save_config(&cfg)?;
    Ok(cfg.clone())
}

/// Met à la Corbeille les conversations archivées depuis plus de `days` jours de la config,
/// puis oublie les projets et hubs archivés depuis plus de `days` jours qui n'ont plus rien
/// dans les archives (voir archive_purge.rs), et range le bilan pour l'interface. Sans effet si
/// le réglage est coupé, ou si la configuration ne peut pas être enregistrée.
fn purge_expired_archives(app: &AppHandle) {
    let state = app.state::<AppState>();
    if state.config_file.check_writable().is_err() {
        return;
    }
    let days = {
        let cfg = state.config.lock().unwrap();
        if !cfg.archive_auto_trash {
            return;
        }
        cfg.archive_trash_days.clamp(archive_purge::DAYS_MIN, archive_purge::DAYS_MAX)
    };
    let _io = state.archive_io.lock().unwrap();
    let cutoff = archive_purge::cutoff(fsutil::now_ms(), days);
    let expired = archive_purge::expired_conversations(&state.config.lock().unwrap(), cutoff);
    let (mut trashed, mut errors) = (0, Vec::new());
    // La Corbeille est lente : la config n'est verrouillée qu'entre deux conversations.
    for entry in expired {
        match actions::trash_archive(&entry) {
            Ok(()) => {
                drafts::remove(&state.paths.app_dir, &entry.session_id);
                leave_archives(&mut state.config.lock().unwrap(), &entry.session_id, false);
                trashed += 1;
            }
            Err(e) => errors.push(restore_item_error(&entry.title, &e)),
        }
    }
    let mut cfg = state.config.lock().unwrap();
    let forgotten = archive_purge::forget_expired_containers(&mut cfg, cutoff);
    let (config, failure) = if trashed + forgotten > 0 {
        match state.save_config(&cfg) {
            Ok(()) => (Some(cfg.clone()), None),
            Err(e) => (None, Some(e)),
        }
    } else {
        (None, None)
    };
    drop(cfg);
    if app.state::<archive_purge::PurgeWorker>().add(days, config, trashed, forgotten, errors, failure) {
        let _ = app.emit(archive_purge::EVT_PURGED, ());
    }
}

/// Purge des archives anciennes : au démarrage, à chaque changement du réglage, puis toutes
/// les heures.
fn start_archive_purge(app: AppHandle) {
    let (tx, rx) = mpsc::channel();
    app.state::<archive_purge::PurgeWorker>().set_waker(tx);
    std::thread::spawn(move || loop {
        purge_expired_archives(&app);
        if let Err(mpsc::RecvTimeoutError::Disconnected) = rx.recv_timeout(archive_purge::INTERVAL) {
            return;
        }
    });
}

/// Bilan des purges pas encore montré (au chargement, et à l'évènement `archives-purged`).
#[tauri::command]
fn archive_purge_report(worker: State<archive_purge::PurgeWorker>) -> Option<archive_purge::Report> {
    worker.take()
}

/// Hand off, étape 2 : réponse de la parente à la consigne du résumé de passation, lue dans
/// son `.jsonl`, et premier message de la suite (avec les autres membres de son hub, le cas
/// échéant). `None` : réponse vide ou introuvable.
#[tauri::command(async)]
fn handoff_summary(
    state: State<AppState>,
    session_id: String,
    cwd: Option<String>,
    prompt: String,
    parent_title: String,
) -> Result<Option<handoff::Summary>, String> {
    actions::validate_session_id(&session_id)?;
    let Some(path) = conversation::locate(state.scanner.root(), &session_id, cwd.as_deref()) else { return Ok(None) };
    let cfg = state.config.lock().unwrap().clone();
    let hub = hubs::hub_of(&cfg, &session_id).and_then(|_| {
        let titles: HashMap<String, String> = state
            .scanner
            .scan()
            .into_iter()
            .flat_map(|p| p.sessions.into_iter().map(|s| (s.id, s.title)))
            .chain(cfg.archives.iter().map(|a| (a.session_id.clone(), a.title.clone())))
            .collect();
        let names = hubs::messaging_names(&claude_dir(&state).join("sessions"));
        hubs::handoff_context(&cfg, &session_id, |id| titles.get(id).cloned(), &names)
    });
    Ok(handoff::read_summary(&path, &prompt, &parent_title, hub.as_ref()))
}

/// Dossier de Claude Code (`~/.claude` ou `$CLAUDE_CONFIG_DIR`).
fn claude_dir(state: &AppState) -> &Path {
    let root = state.scanner.root();
    root.parent().unwrap_or(root)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HandoffFinish {
    config: Config,
    /// La parente n'a pas pu être archivée (la suite est créée et le lien enregistré).
    archive_error: Option<String>,
}

/// Hand off, dernière étape (la suite a reçu son premier message) : la suite prend la
/// section et la couleur de la parente, le lien parente → suite est enregistré, et la
/// parente est archivée. `project_key` : dossier de stockage de la parente.
#[tauri::command(async)]
fn handoff_finish(app: AppHandle, state: State<AppState>, project_key: String, parent_id: String, successor_id: String) -> Result<HandoffFinish, String> {
    actions::validate_session_id(&parent_id)?;
    actions::validate_session_id(&successor_id)?;
    state.config_file.check_writable()?;
    // Le terminal de la parente vient d'être arrêté : son fichier peut rester verrouillé un
    // court instant. Elle vient d'écrire son résumé : pas de vérification « modifiée il y a peu ».
    let mut archive_error = None;
    for attempt in 0..5 {
        if attempt > 0 {
            std::thread::sleep(Duration::from_millis(300));
        }
        match archive_one(&state, &project_key, &parent_id, true) {
            Ok(()) => {
                archive_error = None;
                break;
            }
            Err(e) => archive_error = Some(e),
        }
    }
    let config = {
        let mut cfg = state.config.lock().unwrap();
        handoff::apply(&mut cfg, &parent_id, &successor_id, fsutil::now_ms());
        state.save_config(&cfg)?;
        cfg.clone()
    };
    emit_suggestions(&app);
    Ok(HandoffFinish { config, archive_error })
}

/// Réglages des propositions de skills, bornés (fichier modifié à la main).
fn skill_settings(state: &AppState) -> config::SkillSettings {
    let mut s = state.config.lock().unwrap().modules.skills.clone();
    s.window_days = s.window_days.clamp(config::SKILL_WINDOW_RANGE.0, config::SKILL_WINDOW_RANGE.1);
    s.threshold = s.threshold.clamp(config::SKILL_THRESHOLD_RANGE.0, config::SKILL_THRESHOLD_RANGE.1);
    s
}

/// Retire les occurrences trop anciennes des propositions de skills. Sans effet si la configuration
/// est illisible : la durée réglée par l'utilisateur est inconnue.
fn purge_skills(state: &AppState, skills: &skills::SkillStore, settings: &config::SkillSettings) -> Result<(), String> {
    if state.config_file.check_writable().is_err() {
        return Ok(());
    }
    skills.update(|s| skills::purge(s, fsutil::now_ms(), settings.window_days))
}

/// Question de l'analyse de fin de conversation pour cette conversation : skills et
/// commandes disponibles dans son dossier (hors commandes intégrées), skills que l'agent y a
/// lancés et propositions connues.
#[tauri::command(async)]
fn skills_analysis_prompt(state: State<AppState>, skills: State<skills::SkillStore>, session_id: String, cwd: String) -> Result<String, String> {
    actions::validate_session_id(&session_id)?;
    let settings = skill_settings(&state);
    let _ = purge_skills(&state, &skills, &settings);
    let used = conversation::locate(state.scanner.root(), &session_id, Some(&cwd))
        .map(|path| skills::skills_used_by_agent(&conversation::read_chunk(&path, 0, 0).entries))
        .unwrap_or_default();
    Ok(skills::analysis_prompt(&available_skills(&state, &cwd), &used, &skills.get()))
}

fn chantier_on(state: &AppState) -> bool {
    state.config.lock().unwrap().modules.chantier.enabled
}

/// Lots et tickets du `.scratch/` du projet `project` (voir chantier.rs). Liste vide : module
/// Chantier désactivé, ou pas de chantier.
#[tauri::command(async)]
fn chantier_read(state: State<AppState>, project: String) -> Vec<chantier::Lot> {
    if !chantier_on(&state) {
        return Vec::new();
    }
    chantier::read(Path::new(&project))
}

/// Dossiers du `.scratch/` du projet `project` qui ne sont pas des lots (voir chantier.rs),
/// proposés au nettoyage. Liste vide si le module Chantier est désactivé.
#[tauri::command(async)]
fn chantier_strays(state: State<AppState>, project: String) -> Vec<chantier::Stray> {
    if !chantier_on(&state) {
        return Vec::new();
    }
    chantier::strays(Path::new(&project))
}

/// Met à la Corbeille le dossier `dir` du `.scratch/` de `project`, s'il n'est pas un lot.
#[tauri::command(async)]
fn chantier_trash_stray(state: State<AppState>, project: String, dir: String) -> Result<(), String> {
    let path = chantier_on(&state).then(|| chantier::stray_path(Path::new(&project), &dir)).flatten();
    let Some(path) = path else {
        return Err(ui_err("chantier.strayNotFound", json!({ "dir": dir })));
    };
    actions::to_trash(&[path])
}

/// Convention d'en-tête des tickets dans le projet `project` (ADR 0011). `None` : module
/// Chantier désactivé.
#[tauri::command(async)]
fn chantier_convention_check(state: State<AppState>, project: String) -> Option<chantier_convention::Convention> {
    chantier_on(&state).then(|| chantier_convention::check(Path::new(&project)))
}

/// Installe ou met à jour la convention d'en-tête des tickets dans `project` (ADR 0011) ; en
/// p4, fichier ouvert dans la changelist par défaut.
#[tauri::command(async)]
fn chantier_convention_install(app: AppHandle, project: String) -> Result<chantier_convention::Installed, String> {
    let dir = Path::new(&project);
    let repo = review::commands::p4_repo(&app, dir)?;
    let p4 = repo.as_ref().map(review::agents::RepoP4);
    chantier_convention::install(dir, p4.as_ref().map(|p| p as &dyn review::agents::P4))
}

/// Parmi les dossiers de projet `projects`, ceux qui ont un chantier (voir chantier.rs). Liste
/// vide si le module Chantier est désactivé.
#[tauri::command(async)]
fn chantier_projects(state: State<AppState>, projects: Vec<String>) -> Vec<String> {
    if !chantier_on(&state) {
        return Vec::new();
    }
    projects.into_iter().filter(|p| chantier::has_board(Path::new(p))).collect()
}

/// Ouvre un fichier du chantier (spec ou ticket, chemin relatif au projet) avec l'application
/// par défaut.
#[tauri::command]
fn chantier_open(app: tauri::AppHandle, project: String, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let Some(file) = chantier::file_path(Path::new(&project), &path) else {
        return Err(ui_err("attachments.fileNotFound", json!({})));
    };
    app.opener()
        .open_path(file.to_string_lossy(), None::<&str>)
        .map_err(|e| ui_err("chantier.openFailed", json!({ "detail": e.to_string() })))
}

/// Une vue Chantier s'ouvre sur `project` : son `.scratch/` est surveillé, et chaque changement
/// envoie `chantier-changed` (voir chantier_watch.rs). Rien si le module est désactivé.
#[tauri::command]
fn chantier_watch(app: AppHandle, state: State<AppState>, watches: State<chantier_watch::BoardWatches>, project: String) {
    if !chantier_on(&state) {
        return;
    }
    watches.watch(&app, &project);
}

/// Une vue Chantier sur `project` se ferme : surveillance arrêtée à la dernière.
#[tauri::command]
fn chantier_unwatch(watches: State<chantier_watch::BoardWatches>, project: String) {
    watches.unwatch(&project);
}

/// Files de tickets du Chantier enregistrées (voir chantier_queue.rs) ; null : aucune.
#[tauri::command(async)]
fn chantier_queues_load(state: State<AppState>) -> Result<serde_json::Value, String> {
    chantier_queue::load(&state.paths.app_dir)
}

#[tauri::command(async)]
fn chantier_queues_save(state: State<AppState>, queues: serde_json::Value) -> Result<(), String> {
    chantier_queue::save(&state.paths.app_dir, &queues)
}

/// Tâches planifiées et exécutions enregistrées (voir scheduled_tasks.rs) ; null : aucune.
#[tauri::command(async)]
fn scheduled_tasks_load(state: State<AppState>) -> Result<serde_json::Value, String> {
    scheduled_tasks::load(&state.paths.app_dir)
}

#[tauri::command(async)]
fn scheduled_tasks_save(state: State<AppState>, data: serde_json::Value) -> Result<(), String> {
    scheduled_tasks::save(&state.paths.app_dir, &data)
}

/// `owner` tient l'ordinateur éveillé (`on`) ou le relâche (voir keep_awake.rs).
#[tauri::command]
fn keep_awake(awake: State<keep_awake::KeepAwake>, owner: String, on: bool) {
    awake.set(&owner, on);
}

/// Noms des skills et commandes disponibles dans ce dossier, hors commandes intégrées.
fn available_skills(state: &AppState, cwd: &str) -> Vec<String> {
    let cwd_path = Some(Path::new(cwd)).filter(|p| p.is_dir());
    let mut names: Vec<String> = commands_list::discover(claude_dir(state), cwd_path)
        .into_iter()
        .filter(|e| e.source != commands_list::Source::Builtin)
        .map(|e| e.name)
        .collect();
    names.sort();
    names.dedup();
    names
}

/// L'analyse de fin de conversation vaut la peine (voir `skills::should_analyse`) : pas de
/// commande déjà tapée par l'utilisateur, pas une grosse conversation dont le cache a expiré
/// (même seuil que l'alerte « cache expiré »). Conversation
/// introuvable : `true` (l'analyse échouera plus loin, en silence, comme avant).
#[tauri::command(async)]
fn skills_should_analyse(state: State<AppState>, session_id: String, cwd: String) -> Result<bool, String> {
    actions::validate_session_id(&session_id)?;
    let Some(path) = conversation::locate(state.scanner.root(), &session_id, Some(&cwd)) else { return Ok(true) };
    let builtins = commands_list::builtins().into_iter().map(|e| e.name.to_lowercase()).collect();
    let cache_alert_percent = state.config.lock().unwrap().suggestions.cache_alert_percent;
    Ok(skills::should_analyse(&path, &builtins, fsutil::now_ms(), cache_alert_percent))
}

/// Lit la réponse de l'analyse dans le `.jsonl` et la rattache. `false` : pas encore de
/// réponse lisible (l'interface relit à chaque écriture du `.jsonl`, puis abandonne).
#[tauri::command(async)]
fn skills_record(state: State<AppState>, skills: State<skills::SkillStore>, session_id: String, cwd: String, prompt: String) -> Result<bool, String> {
    actions::validate_session_id(&session_id)?;
    let Some(path) = conversation::locate(state.scanner.root(), &session_id, Some(&cwd)) else { return Ok(false) };
    let Some(verdict) = skills::read_verdict(&path, &prompt) else { return Ok(false) };
    let verdict = skills::screen(verdict, &available_skills(&state, &cwd));
    let project = skills::project_of(&cwd);
    let chain = handoff::chain_root(&state.config.lock().unwrap(), &session_id);
    skills.update(|s| skills::record(s, verdict, &project, &session_id, &chain, fsutil::now_ms()))?;
    Ok(true)
}

/// Propositions en attente et rappel dû.
#[tauri::command]
fn skills_list(state: State<AppState>, skills: State<skills::SkillStore>) -> Result<skills::Listing, String> {
    let settings = skill_settings(&state);
    let now = fsutil::now_ms();
    purge_skills(&state, &skills, &settings)?;
    Ok(skills::listing(&skills.get(), now, &settings))
}

/// Ouverture de la fenêtre « Skills proposés » : date de la revue.
#[tauri::command]
fn skills_mark_reviewed(skills: State<skills::SkillStore>) -> Result<(), String> {
    skills.update(|s| s.last_review = Some(fsutil::now_ms()))
}

/// Refuse une proposition (`refused`) ou la marque créée (`created`).
#[tauri::command]
fn skills_set_status(skills: State<skills::SkillStore>, id: String, status: skills::Status) -> Result<(), String> {
    skills.update(|s| {
        if let Some(p) = s.proposals.iter_mut().find(|p| p.id == id) {
            p.status = status;
        }
    })
}

/// Premier message de la conversation qui crée le skill (`project_scope` : skill du projet).
#[tauri::command]
fn skills_creation_message(skills: State<skills::SkillStore>, id: String, project_scope: bool) -> Option<String> {
    skills.get().proposals.iter().find(|p| p.id == id).map(|p| skills::creation_message(p, project_scope))
}

/// Applique une modification des hubs, enregistre et renvoie la configuration. Les suggestions
/// sont recalculées (règle « hub » : deux conversations regroupées n'ont plus de suggestion).
fn change_hubs(app: &AppHandle, change: impl FnOnce(&mut Config) -> Result<(), String>) -> Result<Config, String> {
    let state = app.state::<AppState>();
    let config = {
        let mut cfg = state.config.lock().unwrap();
        let mut next = cfg.clone();
        change(&mut next)?;
        state.save_config(&next)?;
        *cfg = next;
        cfg.clone()
    };
    emit_suggestions(app);
    Ok(config)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HubCreated {
    config: Config,
    hub_id: String,
}

/// Crée un hub vide (placé en dernier).
#[tauri::command]
fn hub_create(app: AppHandle, name: String, color: Option<String>) -> Result<HubCreated, String> {
    let mut hub_id = String::new();
    let config = change_hubs(&app, |cfg| {
        hub_id = hubs::create(cfg, &name, color, fsutil::now_ms())?;
        Ok(())
    })?;
    Ok(HubCreated { config, hub_id })
}

/// Renomme un hub et change sa couleur (`color` : `None` = couleur par défaut).
#[tauri::command]
fn hub_update(app: AppHandle, hub_id: String, name: String, color: Option<String>) -> Result<Config, String> {
    change_hubs(&app, |cfg| hubs::update(cfg, &hub_id, &name, color))
}

/// Supprime un hub : seulement le regroupement, ses conversations ne sont pas touchées.
#[tauri::command]
fn hub_delete(app: AppHandle, hub_id: String) -> Result<Config, String> {
    change_hubs(&app, |cfg| hubs::delete(cfg, &hub_id))
}

/// Range une conversation dans un hub avec ce rôle (ou change son rôle) ; elle quitte son
/// ancien hub, et un nouveau coordinateur rétrograde l'ancien en exécutant.
#[tauri::command]
fn hub_set_member(app: AppHandle, hub_id: String, conversation_id: String, role: config::HubRole) -> Result<Config, String> {
    actions::validate_session_id(&conversation_id)?;
    change_hubs(&app, |cfg| hubs::set_member(cfg, &hub_id, &conversation_id, role))
}

#[tauri::command]
fn hub_remove_member(app: AppHandle, hub_id: String, conversation_id: String) -> Result<Config, String> {
    change_hubs(&app, |cfg| hubs::remove_member(cfg, &hub_id, &conversation_id))
}

/// Marque un hub comme archivé, une fois ses conversations archivées par l'interface (une à
/// une, avec la confirmation habituelle). `session_ids` : restaurées avec lui.
#[tauri::command]
fn hub_mark_archived(app: AppHandle, hub_id: String, session_ids: Vec<String>) -> Result<Config, String> {
    change_hubs(&app, |cfg| hubs::mark_archived(cfg, &hub_id, session_ids, fsutil::now_ms()))
}

/// Restaure un hub archivé : remet en place les conversations archivées avec lui (celles qui ne
/// peuvent pas l'être restent dans les archives, signalées dans `errors`) et le fait revenir.
#[tauri::command(async)]
fn hub_restore(app: AppHandle, hub_id: String) -> Result<RestoreProjectResult, String> {
    let result = hub_restore_inner(&app.state::<AppState>(), &hub_id);
    emit_suggestions(&app);
    result
}

fn hub_restore_inner(state: &AppState, hub_id: &str) -> Result<RestoreProjectResult, String> {
    state.config_file.check_writable()?;
    let _io = state.archive_io.lock().unwrap();
    let ids = hubs::archived_ids(&state.config.lock().unwrap(), hub_id)?;
    let (restored, errors) = restore_ids(state, &ids);
    let mut cfg = state.config.lock().unwrap();
    // Hub supprimé pendant la restauration : les conversations restaurées sont enregistrées quand même.
    let unarchived = hubs::unarchive(&mut cfg, hub_id);
    state.save_config(&cfg)?;
    unarchived?;
    Ok(RestoreProjectResult { config: cfg.clone(), restored, errors })
}

/// Fil des messages entre conversations d'un hub (voir messages.rs) : lu dans les `.jsonl` de
/// ses membres seulement (relus seulement s'ils ont changé). Hub inconnu ou format
/// inattendu : fil vide. Les noms appris en appariant envois et réceptions sont gardés.
#[tauri::command(async)]
fn hub_messages(state: State<AppState>, store: State<messages::MessageStore>, hub_id: String) -> Vec<messages::HubMessage> {
    let cfg = state.config.lock().unwrap().clone();
    let Some(hub) = hubs::find(&cfg, &hub_id) else { return Vec::new() };
    let members: Vec<(String, std::sync::Arc<Vec<messages::CrossMessage>>)> = hub
        .members
        .iter()
        .filter(|m| actions::validate_session_id(&m.conversation_id).is_ok())
        .filter_map(|m| {
            let archived = cfg.archives.iter().find(|a| a.session_id == m.conversation_id).map(|a| PathBuf::from(&a.archived_file));
            let path = archived.or_else(|| conversation::locate(state.scanner.root(), &m.conversation_id, None))?;
            Some((m.conversation_id.clone(), store.read(&path)))
        })
        .collect();
    let names = messaging_directory_inner(&state);
    let (thread, learned) = messages::hub_thread(&members, &names);
    state.scanner.remember_names(&learned);
    thread
}

/// Noms de messagerie connus (en cours, et déjà vus), pour relier un message à sa conversation
/// (voir `messages::resolve` et src/messages.ts).
#[tauri::command(async)]
fn messaging_directory(state: State<AppState>) -> Vec<messages::NameUse> {
    messaging_directory_inner(&state)
}

/// Nom de messagerie actuel d'une conversation, si elle tourne en ce moment (lu dans
/// `~/.claude/sessions/`, voir ADR 0002) : « + Exécutant » le donne à l'exécutant pour qu'il
/// rende compte à son coordinateur. `None` : elle ne tourne pas (ou format inattendu).
#[tauri::command(async)]
fn messaging_name(state: State<AppState>, session_id: String) -> Option<String> {
    hubs::messaging_names(&claude_dir(&state).join("sessions")).remove(&session_id)
}

fn messaging_directory_inner(state: &AppState) -> Vec<messages::NameUse> {
    state.scanner.remember_names(&messages::running_names(&claude_dir(state).join("sessions")))
}

/// Observe `~/.claude/projects` et émet `sessions-changed` (au plus une fois toutes
/// les ~1,5 s) quand un `.jsonl` ou un titre de conversation change. Émet aussi
/// `conversation-changed` (identifiant de la conversation) dès qu'un `.jsonl` change, au
/// plus toutes les ~250 ms, pour l'interface de conversation affichée en direct.
/// Les `.jsonl` qui changent alimentent aussi les échanges entre conversations (règle « hub »
/// des suggestions), par lots de ~2 s ; au démarrage, seules les conversations récentes
/// ([`messages::EXCHANGE_RECENT_MS`]) sont lues.
fn start_watcher(app: tauri::AppHandle, root: PathBuf) {
    let (tx, rx) = mpsc::channel::<()>();
    let (tx_conv, rx_conv) = mpsc::channel::<(String, Option<PathBuf>)>();
    let (tx_exch, rx_exch) = mpsc::channel::<(String, PathBuf)>();
    let root_for_filter = root.clone();
    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        let mut relevant = false;
        for p in &event.paths {
            let depth = p.strip_prefix(&root_for_filter).map(|r| r.components().count()).unwrap_or(0);
            let is_jsonl = p.extension().is_some_and(|x| x == "jsonl");
            let is_title = p.file_name().is_some_and(|n| n == "custom-title.json");
            // projet/session.jsonl (2), nouveau dossier projet (1), projet/session/custom-title.json (3)
            relevant |= (is_jsonl && depth == 2) || depth == 1 || (is_title && depth == 3);
            if is_jsonl && depth == 2
                && let Some(stem) = p.file_stem()
            {
                let _ = tx_conv.send((stem.to_string_lossy().to_string(), Some(p.clone())));
                let _ = tx_exch.send((stem.to_string_lossy().to_string(), p.clone()));
            }
            // projet/session/subagents/agent-….jsonl (4) : fil d'un sous-agent, relu par
            // l'interface s'il est déplié.
            if is_jsonl && depth == 4 {
                let session = p.parent().filter(|d| d.file_name().is_some_and(|n| n == "subagents")).and_then(Path::parent);
                if let Some(name) = session.and_then(Path::file_name) {
                    let _ = tx_conv.send((name.to_string_lossy().to_string(), None));
                }
            }
        }
        if relevant {
            let _ = tx.send(());
        }
    });
    let Ok(mut watcher) = watcher else { return };
    // Absent tant que Claude Code n'a jamais tourné : on ne peut surveiller qu'un dossier existant.
    let _ = std::fs::create_dir_all(&root);
    if watcher.watch(&root, RecursiveMode::Recursive).is_err() {
        return;
    }
    let app_conv = app.clone();
    let app_exch = app.clone();
    std::thread::spawn(move || {
        let since = fsutil::now_ms().saturating_sub(messages::EXCHANGE_RECENT_MS);
        update_exchanges(&app_exch, &messages::recent_conversation_files(&root, since));
        while let Ok(first) = rx_exch.recv() {
            // Regroupe les écritures d'une conversation active pendant ~2 s.
            let mut files = HashMap::from([first]);
            let until = Instant::now() + Duration::from_secs(2);
            while let Some(left) = until.checked_duration_since(Instant::now()) {
                match rx_exch.recv_timeout(left) {
                    Ok((id, path)) => {
                        files.insert(id, path);
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            update_exchanges(&app_exch, &files.into_iter().collect::<Vec<_>>());
        }
    });
    std::thread::spawn(move || {
        // Le watcher vit aussi longtemps que ce thread.
        let _watcher = watcher;
        while rx.recv().is_ok() {
            // Regroupe les évènements reçus pendant 1,5 s : une conversation active écrit en
            // continu, attendre la fin de la rafale n'émettrait jamais.
            let until = Instant::now() + Duration::from_millis(1500);
            while let Some(left) = until.checked_duration_since(Instant::now()) {
                if rx.recv_timeout(left).is_err() {
                    break;
                }
            }
            let _ = app.emit("sessions-changed", ());
        }
    });
    std::thread::spawn(move || {
        while let Ok(first) = rx_conv.recv() {
            // Regroupe les évènements reçus pendant 250 ms : une émission par conversation.
            // Le chemin n'est connu que pour le `.jsonl` de la conversation elle-même.
            let mut ids: HashMap<String, Option<PathBuf>> = HashMap::from([first]);
            let until = Instant::now() + Duration::from_millis(250);
            while let Some(left) = until.checked_duration_since(Instant::now()) {
                match rx_conv.recv_timeout(left) {
                    Ok((id, path)) => {
                        let slot = ids.entry(id).or_insert(None);
                        if path.is_some() {
                            *slot = path;
                        }
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => break,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                }
            }
            for (id, path) in ids {
                // Tour interrompu (Échap) : pas de hook `Stop`, l'état est corrigé ici.
                if let Some(path) = path {
                    activity::on_transcript_changed(&id, &path);
                }
                let _ = app_conv.emit("conversation-changed", id);
            }
        }
    });
}

/// Sous-commandes appelées par Claude Code ou par Claude, à traiter avant tout démarrage de Tauri :
/// - `hook` (hooks, voir activity.rs) : écrit l'état de la conversation ;
/// - `statusline` (ligne d'état, voir limits.rs) : écrit les limites d'utilisation et
///   affiche la ligne d'état ;
/// - `trash <chemin>…` (voir trash_command.rs) : met à la Corbeille, ou échoue.
///
/// Renvoie le code de sortie si la ligne de commande était l'une d'elles : toujours 0 pour les deux
/// premières, même en cas d'erreur.
pub fn run_subcommand() -> Option<i32> {
    let arg = std::env::args().nth(1)?;
    let known = [activity::HOOK_SUBCOMMAND, limits::STATUSLINE_SUBCOMMAND, trash_command::TRASH_SUBCOMMAND];
    let name = known.into_iter().find(|n| *n == arg)?;
    crash_log::install(&AppPaths::detect().app_dir, name);
    match name {
        activity::HOOK_SUBCOMMAND => activity::run_hook(),
        limits::STATUSLINE_SUBCOMMAND => limits::run_statusline(),
        _ => return Some(trash_command::run(std::env::args_os().skip(2))),
    }
    Some(0)
}

/// Seconde ouverture de l'app (raccourci, menu Démarrer) : elle se termine (plugin
/// `single-instance`) et la fenêtre déjà ouverte revient au premier plan.
fn on_second_instance(app: &AppHandle, _argv: Vec<String>, _cwd: String) {
    system_notify::focus_main_window(app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let paths = AppPaths::detect();
    crash_log::install(&paths.app_dir, crash_log::APP);
    // Avant tout autre thread : `PATH` du shell de l'utilisateur (voir shell_env.rs).
    #[cfg(target_os = "macos")]
    shell_env::import_login_path();
    let _ = std::fs::create_dir_all(&paths.app_dir);
    let app_dir = paths.app_dir.clone();
    let (config_file, config) = ConfigFile::open(paths.config_file.clone());
    let state = AppState {
        scanner: Scanner::new(paths.claude_projects.clone(), paths.cache_file.clone()),
        config: Mutex::new(config),
        config_file,
        archive_io: Mutex::new(()),
        terminal: actions::detect_terminal(),
        paths,
    };

    tauri::Builder::default()
        // En premier (recommandation du plugin) : une seconde instance se termine avant
        // d'initialiser quoi que ce soit d'autre. Les sous-commandes `hook` / `statusline`
        // ne passent jamais ici (traitées dans main.rs avant `run`) : elles tournent toujours
        // en parallèle de l'app.
        .plugin(tauri_plugin_single_instance::init(on_second_instance))
        .plugin(tauri_plugin_dialog::init())
        // Liens des réponses de l'agent ouverts dans le navigateur (http/https uniquement).
        .plugin(tauri_plugin_opener::init())
        // Mises à jour : uniquement quand l'utilisateur clique sur « Vérifier les mises à jour ».
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Notifications système : fin de tour, action requise (réglage « Affichage »).
        .plugin(tauri_plugin_notification::init())
        .manage(state)
        // Terminaux intégrés (voir pty.rs).
        .manage(pty::PtyManager::default())
        .manage(chantier_watch::BoardWatches::default())
        .manage(commands_list::ListingCache::default())
        .manage(files_list::FileListCache::default())
        // Messages entre conversations déjà lus, par fichier (voir messages.rs).
        .manage(messages::MessageStore::default())
        // Échanges entre conversations, pour la suggestion de hub (voir messages.rs).
        .manage(messages::ExchangeTracker::default())
        // Dernier remplissage du contexte de chaque conversation (voir context.rs).
        .manage(context::ContextStore::load(&app_dir))
        // Dernière reprise de chaque conversation, pour la suggestion « reprise sans cache ».
        .manage(suggestions::ResumeStore::default())
        // Langues traduites et appels `claude -p` (voir languages.rs).
        .manage(languages::LanguageStore::new(&app_dir))
        // Propositions de skills (voir skills.rs).
        .manage(skills::SkillStore::load(&app_dir))
        // Gestionnaires de versions détectés, par dossier (voir vcs/mod.rs).
        .manage(vcs::VcsCache::default())
        .manage(keep_awake::KeepAwake::default())
        // Vérifications de fin de tour (voir checks/mod.rs).
        .manage(checks::TurnChecksManager::default())
        .manage(checks::ProposalStore::default())
        .manage(checks::detect::HistoryCache::default())
        // Réponses déjà lues pour le tableau de bord d'usage (voir usage.rs).
        .manage(usage::UsageCache::default())
        .manage(archive_purge::PurgeWorker::default())
        .on_window_event(pty::on_window_event)
        .setup(|app| {
            // Restes d'une fermeture brutale (plantage, arrêt forcé).
            attachments::clear(&drafts::attached(&app.state::<AppState>().paths.app_dir));
            // Fichiers « avant » du diff externe (voir vcs/external.rs) : en tâche de fond, un
            // gros dossier ou un fichier tenu par un éditeur Unreal ne retarde pas le démarrage.
            std::thread::spawn(|| {
                let _ = vcs::external::clear_all();
            });
            let root = app.state::<AppState>().paths.claude_projects.clone();
            start_watcher(app.handle().clone(), root);
            start_archive_purge(app.handle().clone());
            // États des conversations écrits par les hooks (voir activity.rs).
            let app_dir = app.state::<AppState>().paths.app_dir.clone();
            activity::start_watcher(app.handle().clone(), &app_dir);
            // Limites d'utilisation écrites par la ligne d'état (voir limits.rs).
            limits::start_watcher(app.handle().clone(), &app_dir);
            // Contexte de chaque conversation, écrit par la ligne d'état : les suggestions
            // sont recalculées à chaque changement (voir context.rs et suggestions.rs).
            context::start_watcher(app.handle().clone(), &app_dir, emit_suggestions);
            // Erreurs p4 de la changelist de conversation : règle « p4 » des suggestions.
            vcs::changelist::start_watcher(app.handle().clone(), &app_dir, emit_suggestions);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            scan,
            search_sessions,
            search_all,
            conversation_read,
            tool_result_read,
            subagent_read,
            conversation_export,
            conversation_tool_preview,
            list_slash_commands,
            skill_files,
            skill_file_read,
            skill_file_open,
            list_files,
            get_config,
            save_config,
            config_issue,
            config_retry,
            crash_log_take,
            crash_log_open,
            add_project,
            project_language,
            set_project_language,
            launch_claude,
            open_folder,
            archive_session,
            restore_archive,
            mark_project_archived,
            restore_project,
            trash_session,
            trash_archive,
            archive_purge_report,
            check_open_elsewhere,
            handoff_summary,
            handoff_finish,
            skills_analysis_prompt,
            skills_should_analyse,
            skills_record,
            skills_list,
            skills_mark_reviewed,
            skills_set_status,
            skills_creation_message,
            chantier_read,
            chantier_strays,
            chantier_trash_stray,
            chantier_convention_check,
            chantier_convention_install,
            chantier_projects,
            chantier_open,
            chantier_watch,
            chantier_unwatch,
            hub_create,
            hub_update,
            hub_delete,
            hub_set_member,
            hub_remove_member,
            hub_mark_archived,
            hub_restore,
            languages::commands::languages_list,
            languages::commands::language_read,
            languages::commands::language_write,
            languages::commands::language_delete,
            languages::commands::claude_ask,
            languages::commands::claude_cancel,
            hub_messages,
            messaging_directory,
            messaging_name,
            attachments::save_pasted_image,
            attachment_preview,
            draft_read,
            draft_write,
            open_attachment,
            pty::commands::pty_resume,
            pty::commands::pty_new_session,
            pty::commands::pty_write,
            pty::commands::pty_resize,
            pty::commands::pty_kill,
            pty::commands::pty_list,
            pty::commands::pty_quit,
            run::commands::run_integrated,
            run::commands::run_external,
            auth::commands::auth_status,
            auth::commands::auth_logout,
            auth::commands::auth_login,
            activity::activity_list,
            activity::activity_interrupted,
            checks::commands::turn_checks_list,
            checks::commands::turn_checks_cancel,
            checks::commands::turn_checks_dismiss,
            checks::commands::checks_suspensions,
            checks::commands::checks_retain,
            checks::commands::checks_answered,
            checks::commands::checks_search_prompt,
            checks::commands::checks_search_result,
            limits::usage_limits,
            usage_report,
            suggestions_list,
            worktrees::commands::is_git_repo,
            mcp::commands::mcp_servers,
            worktrees::commands::worktree_offer,
            changes::commands::changes_files,
            changes::commands::changes_turns,
            changes::commands::changes_reasons,
            changes::commands::changes_open_external_diff,
            changes::commands::changes_add_to_changelist,
            changes_read::commands::changes_set_read,
            changes_read::commands::review_set_read,
            changes_threads::commands::changes_threads,
            changes_threads::commands::changes_reanchor,
            changes_threads::commands::changes_add_comment,
            changes_threads::commands::changes_reply,
            changes_threads::commands::changes_set_resolved,
            changes_threads::commands::changes_thread_prompt,
            changes_threads::commands::changes_thread_reply_read,
            vcs::commands::vcs_detect,
            vcs::commands::vcs_commit,
            chantier_queues_load,
            chantier_queues_save,
            scheduled_tasks_load,
            scheduled_tasks_save,
            scheduled_tasks::commands::scheduled_report,
            scheduled_tasks::commands::scheduled_git_state,
            scheduled_tasks::commands::scheduled_git_changes,
            scheduled_tasks::commands::scheduled_clean_setup,
            scheduled_tasks::commands::scheduled_worktree_create,
            scheduled_tasks::commands::scheduled_worktree_commit,
            scheduled_tasks::commands::scheduled_worktree_has_work,
            scheduled_tasks::commands::scheduled_worktree_remove,
            keep_awake,
            system_notify::notify_system,
            vcs::commands::vcs_files,
            vcs::commands::vcs_prepare_ticket,
            vcs::commands::vcs_inherit_changelist,
            vcs::commands::vcs_pending_changelists,
            vcs::commands::vcs_out_of_changelist,
            vcs::commands::vcs_add_to_changelist,
            vcs::commands::vcs_open_external_diff,
            review::commands::review_default_pitch,
            review::commands::review_default_model,
            review::commands::list_reviewer_agents,
            review::commands::read_reviewer_agent,
            review::commands::save_reviewer_agent,
            review::commands::delete_reviewer_agent,
            review::commands::open_reviewer_agent,
            review::commands::review_first_message,
            review::commands::review_cancel_check,
            review::commands::review_changed_since_approval,
            review::commands::review_start,
            review::commands::review_get,
            review::commands::review_list,
            review::commands::review_reviewer_turn,
            review::commands::review_reformat_message,
            review::commands::review_author_message,
            review::commands::review_author_turn,
            review::commands::review_reviewer_followup,
            review::commands::review_stop_loop,
            review::commands::review_cancel,
            review::commands::review_cost,
            review::commands::review_set_change,
            review::commands::review_set_commit_message,
            review::commands::review_commit_request,
            review::commands::review_commit_read,
            review::commands::review_add_comment,
            review::commands::review_reply,
            review::commands::review_thread_prompt,
            review::commands::review_thread_reply_read,
            review::commands::review_set_resolved,
            review::commands::review_reanchor,
            review::commands::review_resume_loop,
            review::commands::review_approve,
            review::commands::review_push_error_prompt,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            // Les images collées sont des fichiers temporaires : supprimées à la fermeture, sauf
            // celles d'un brouillon.
            if let tauri::RunEvent::Exit = event {
                app.state::<checks::TurnChecksManager>().stop_all();
                attachments::clear(&drafts::attached(&app.state::<AppState>().paths.app_dir));
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restore_item_error_keeps_reason_and_params() {
        let inner = ui_err("actions.archiveFileMissing", json!({ "path": "C:/a.jsonl" }));
        let v: serde_json::Value = serde_json::from_str(&restore_item_error("Menu", &inner)).unwrap();
        assert_eq!(v["uiError"], "archives.restoreItemFailed");
        assert_eq!(v["params"], json!({ "title": "Menu", "reason": "actions.archiveFileMissing", "path": "C:/a.jsonl" }));
        let v: serde_json::Value = serde_json::from_str(&restore_item_error("Menu", "brut")).unwrap();
        assert_eq!(v["params"], json!({ "title": "Menu", "reason": "other", "detail": "brut" }));
    }
}

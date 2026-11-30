//! Module Review : relecture du travail d'une conversation (l'**auteur**) par une conversation
//! **reviewer** en lecture seule, puis par l'utilisateur, avant de pousser. Voir
//! `.scratch/review/spec.md`, ADR 0004 et 0005.

pub mod exchange;
pub mod state;
pub mod threads;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Pitch de base du reviewer, quand l'utilisateur n'en a pas choisi d'autre.
pub const DEFAULT_PITCH: &str = "Tu es le reviewer d'un changement de code écrit par un autre agent (l'auteur). Relis-le comme un développeur senior exigeant mais pragmatique :
- correction : bugs, cas limites, erreurs non gérées, concurrence, fuites ;
- conception : le code est-il à la bonne place, simple, cohérent avec le reste du dépôt ;
- lisibilité : noms, commentaires utiles, code mort ;
- sécurité et performances quand c'est pertinent ;
- tests : ce qui change est-il vérifié.
Lis le code autour du diff pour juger en contexte. Ne signale que ce qui mérite d'être changé, sans pinaillage de style déjà couvert par les outils. Sois précis : fichier, lignes, problème, correction proposée.";

/// Itérations reviewer ↔ auteur par défaut, et bornes.
pub const DEFAULT_MAX_ITERATIONS: u32 = 3;

/// Réglages du module Review (`Config::modules.review`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewSettings {
    /// Module activé : `/review` est intercepté et l'onglet Review apparaît dans les réglages.
    pub enabled: bool,
    /// Pitch de base (`None` : [`DEFAULT_PITCH`]).
    pub base_pitch: Option<String>,
    /// Nombre maximum d'itérations de la boucle automatique.
    pub max_iterations: u32,
    /// Modèle du reviewer (`--model`) ; `None` : celui de Claude Code par défaut.
    pub model: Option<String>,
    /// Réglages par clé de projet.
    pub projects: HashMap<String, ReviewProjectSettings>,
}

impl Default for ReviewSettings {
    fn default() -> Self {
        Self { enabled: false, base_pitch: None, max_iterations: DEFAULT_MAX_ITERATIONS, model: None, projects: HashMap::new() }
    }
}

/// Réglages du module Review propres à un projet.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewProjectSettings {
    /// Ajouté au pitch de base pour ce projet.
    pub pitch_addition: Option<String>,
    /// Modèle du reviewer pour ce projet (prioritaire sur le réglage général).
    pub model: Option<String>,
}

impl ReviewSettings {
    /// Pitch complet pour un projet : pitch de base, puis l'ajout du projet.
    pub fn pitch_for(&self, project_key: &str) -> String {
        let base = self.base_pitch.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(DEFAULT_PITCH);
        match self.projects.get(project_key).and_then(|p| p.pitch_addition.as_deref()).map(str::trim).filter(|s| !s.is_empty()) {
            Some(extra) => format!("{base}\n\nPropre à ce projet :\n{extra}"),
            None => base.to_string(),
        }
    }

    /// Modèle du reviewer pour un projet (`None` : modèle par défaut de Claude Code).
    pub fn model_for(&self, project_key: &str) -> Option<String> {
        let clean = |m: Option<&String>| m.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        clean(self.projects.get(project_key).and_then(|p| p.model.as_ref())).or_else(|| clean(self.model.as_ref()))
    }
}

/// Modules de l'app, chacun avec ses réglages (`Config::modules`).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Modules {
    pub review: ReviewSettings,
}

/// Outils retirés au reviewer : il ne modifie rien et ne lance aucune commande (lecture seule).
pub const REVIEWER_DISALLOWED_TOOLS: &str = "Bash,PowerShell,Edit,Write,NotebookEdit";

/// Arguments ajoutés au lancement de la conversation reviewer : modèle et outils interdits. Le
/// diff lui est donné dans ses messages : pas de `--add-dir` vers un dossier hors du dépôt, qui
/// ferait poser à Claude Code une question de confiance à chaque lancement.
pub fn reviewer_args(settings: &ReviewSettings, review: &state::Review) -> Vec<String> {
    let mut args = Vec::new();
    if let Some(m) = settings.model_for(&review.project_key) {
        args.extend(["--model".to_string(), m]);
    }
    args.extend(["--disallowedTools".to_string(), REVIEWER_DISALLOWED_TOOLS.to_string()]);
    args
}

/// Range le reviewer juste après l'auteur, dans la section de l'auteur.
pub fn place_after(cfg: &mut crate::config::Config, author: &str, reviewer: &str) {
    for prefs in cfg.projects.values_mut() {
        for section in &mut prefs.sections {
            section.conversation_ids.retain(|id| id != reviewer);
        }
    }
    if let Some(section) = cfg.projects.values_mut().flat_map(|p| p.sections.iter_mut()).find(|s| s.conversation_ids.iter().any(|id| id == author)) {
        let pos = section.conversation_ids.iter().position(|id| id == author).map_or(0, |i| i + 1);
        section.conversation_ids.insert(pos, reviewer.to_string());
    }
}

pub mod commands {
    use super::state::{self, Phase, Review, StopReason};
    use super::{exchange, threads};
    use crate::ui_error::ui_err;
    use crate::vcs::{self, Kind};
    use serde::Serialize;
    use serde_json::json;
    use tauri::{AppHandle, Emitter, Manager};

    /// Évènement : une review a changé (charge utile : [`Review`]).
    pub const EVT_REVIEW: &str = "review-changed";

    /// Pitch de base par défaut (bouton « Rétablir le défaut »).
    #[tauri::command]
    pub fn review_default_pitch() -> &'static str {
        super::DEFAULT_PITCH
    }

    fn app_dir(app: &AppHandle) -> std::path::PathBuf {
        app.state::<crate::AppState>().paths.app_dir.clone()
    }

    fn settings(app: &AppHandle) -> super::ReviewSettings {
        app.state::<crate::AppState>().config.lock().unwrap().modules.review.clone()
    }

    fn now() -> u64 {
        crate::activity::now_ms()
    }

    fn load(app: &AppHandle, author_id: &str) -> Result<Review, String> {
        state::load(&app_dir(app), author_id).ok_or_else(|| ui_err("review.notFound", json!({})))
    }

    fn save(app: &AppHandle, mut r: Review) -> Result<Review, String> {
        r.updated_at = now();
        state::save(&app_dir(app), &r)?;
        let _ = app.emit(EVT_REVIEW, &r);
        Ok(r)
    }

    /// Calcule la changelist cible ; une copie de son diff est gardée dans `diff-<n>.diff` (pour
    /// relire ce que le reviewer a reçu). Renvoie le diff, la liste des binaires et le nombre de
    /// fichiers.
    fn write_diff(app: &AppHandle, r: &Review, n: u32) -> Result<(String, Vec<String>, usize), String> {
        let repo = vcs::commands::repo(app, &r.cwd);
        let files = vcs::files(&repo, r.change.as_deref())?;
        let dir = state::work_dir(&app_dir(app), &r.author_id)?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = dir.join(format!("diff-{n}.diff"));
        let text = vcs::full_diff(&files);
        let _ = std::fs::write(&path, &text);
        let binaries = files.iter().filter(|f| f.binary).map(|f| f.path.clone()).collect();
        Ok((text, binaries, files.len()))
    }

    /// Changelist relue en p4 : la changelist de conversation ; à défaut (conversation commencée
    /// avant le module, changelist faite à la main), celle où sont ouverts les fichiers que la
    /// conversation a modifiés, qui devient sa changelist de conversation ; à défaut `default`.
    fn target_changelist(app: &AppHandle, author_id: &str, cwd: &str, repo: &vcs::Repo) -> String {
        let dir = app_dir(app);
        if let Some(c) = vcs::changelist::changelist_of(&dir, author_id) {
            return c;
        }
        let state = app.state::<crate::AppState>();
        let found = crate::conversation::locate(state.scanner.root(), author_id, Some(cwd))
            .map(|t| vcs::changelist::edited_files(&t))
            .and_then(|files| vcs::p4::changelist_of_files(repo, &files));
        match found {
            Some(c) if c != "default" => {
                vcs::changelist::adopt(&dir, author_id, cwd, repo, &c);
                c
            }
            _ => "default".into(),
        }
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Started {
        pub review: Review,
        /// Premier message à taper dans la conversation reviewer.
        pub first_message: String,
        pub config: crate::config::Config,
    }

    /// `/review` : prépare une review du travail de `author_id` (diff de la changelist cible),
    /// la conversation reviewer `reviewer_id` étant lancée ensuite par l'interface.
    #[tauri::command(async)]
    pub fn review_start(app: AppHandle, author_id: String, reviewer_id: String, cwd: String, project_key: String) -> Result<Started, String> {
        crate::actions::validate_session_id(&reviewer_id)?;
        let settings = settings(&app);
        if !settings.enabled {
            return Err(ui_err("review.disabled", json!({})));
        }
        if let Some(existing) = state::load(&app_dir(&app), &author_id).filter(Review::is_active) {
            return Err(ui_err(if existing.phase == Phase::Loop { "review.alreadyRunning" } else { "review.alreadyOpen" }, json!({})));
        }
        let repo = vcs::commands::repo(&app, &cwd);
        let change = (repo.kind == Kind::P4).then(|| target_changelist(&app, &author_id, &cwd, &repo));
        let review = Review {
            author_id: author_id.clone(),
            reviewer_id: reviewer_id.clone(),
            cwd: cwd.clone(),
            project_key: project_key.clone(),
            change,
            phase: Phase::Loop,
            max_iterations: settings.max_iterations.max(1),
            started_at: now(),
            ..Default::default()
        };
        let (diff, binaries, count) = write_diff(&app, &review, 1)?;
        if count == 0 {
            return Err(ui_err("review.nothingToReview", json!({})));
        }
        let root = repo.root.to_string_lossy().to_string();
        let first_message = exchange::reviewer_first(&settings.pitch_for(&project_key), &root, &diff, &binaries);
        let review = save(&app, review)?;
        let state = app.state::<crate::AppState>();
        let config = {
            let mut cfg = state.config.lock().unwrap();
            super::place_after(&mut cfg, &author_id, &reviewer_id);
            state.save_config(&cfg)?;
            cfg.clone()
        };
        Ok(Started { review, first_message, config })
    }

    #[tauri::command]
    pub fn review_get(app: AppHandle, author_id: String) -> Option<Review> {
        state::load(&app_dir(&app), &author_id)
    }

    #[tauri::command]
    pub fn review_list(app: AppHandle) -> Vec<Review> {
        state::list(&app_dir(&app))
    }

    /// Dernière réponse d'une conversation à `prompt` (voir `handoff::last_reply`).
    fn last_reply(app: &AppHandle, session_id: &str, cwd: &str, prompt: &str) -> Option<String> {
        let state = app.state::<crate::AppState>();
        let path = crate::conversation::locate(state.scanner.root(), session_id, Some(cwd))?;
        let chunk = crate::conversation::read_chunk(&path, 0, 0);
        crate::handoff::last_reply(&chunk.entries, prompt)
    }

    /// Lecture du tour du reviewer.
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase", tag = "kind")]
    pub enum ReviewerTurn {
        /// Réponse pas encore écrite dans le `.jsonl` : relire un peu plus tard.
        NoReply,
        /// Pas de bloc JSON lisible.
        Invalid,
        /// `open` : fils encore à traiter.
        Verdict { approved: bool, open: usize, review: Review },
    }

    /// Fin d'un tour du reviewer : lit son verdict et l'applique aux fils.
    #[tauri::command(async)]
    pub fn review_reviewer_turn(app: AppHandle, author_id: String, prompt: String) -> Result<ReviewerTurn, String> {
        let mut r = load(&app, &author_id)?;
        let Some(reply) = last_reply(&app, &r.reviewer_id, &r.cwd, &prompt) else { return Ok(ReviewerTurn::NoReply) };
        let Some(v) = exchange::parse_verdict(&reply) else { return Ok(ReviewerTurn::Invalid) };
        exchange::apply_verdict(&mut r, &v, now());
        let base = root(&app, &r);
        threads::fill_anchors(&mut r, |p| threads::file_lines(&base, p));
        let open = r.open_count();
        let review = save(&app, r)?;
        Ok(ReviewerTurn::Verdict { approved: v.approved(), open, review })
    }

    /// Demande de reformatage au reviewer.
    #[tauri::command]
    pub fn review_reformat_message() -> &'static str {
        exchange::REFORMAT
    }

    /// Message à taper chez l'auteur (fils qui attendent sa réponse), ou `None`.
    #[tauri::command]
    pub fn review_author_message(app: AppHandle, author_id: String) -> Result<Option<String>, String> {
        Ok(exchange::author_message(&load(&app, &author_id)?))
    }

    /// Fin d'un tour de l'auteur : enregistre sa réponse dans les fils. `false` : réponse pas
    /// encore écrite dans le `.jsonl`.
    #[tauri::command(async)]
    pub fn review_author_turn(app: AppHandle, author_id: String, prompt: String) -> Result<bool, String> {
        let mut r = load(&app, &author_id)?;
        let Some(reply) = last_reply(&app, &r.author_id, &r.cwd, &prompt) else { return Ok(false) };
        exchange::apply_author_reply(&mut r, &reply, now());
        save(&app, r)?;
        Ok(true)
    }

    /// Itération suivante : nouveau diff et message de suite au reviewer.
    #[tauri::command(async)]
    pub fn review_reviewer_followup(app: AppHandle, author_id: String) -> Result<String, String> {
        let mut r = load(&app, &author_id)?;
        r.iteration += 1;
        let (diff, _, _) = write_diff(&app, &r, r.iteration + 1)?;
        let msg = exchange::reviewer_followup(&r, &diff);
        save(&app, r)?;
        Ok(msg)
    }

    /// Fin de la boucle automatique : la review passe à la relecture par l'utilisateur.
    #[tauri::command]
    pub fn review_stop_loop(app: AppHandle, author_id: String, reason: StopReason) -> Result<Review, String> {
        let mut r = load(&app, &author_id)?;
        if r.phase == Phase::Loop {
            r.phase = Phase::Diff;
            r.stop_reason = Some(reason);
        }
        save(&app, r)
    }

    /// Abandonne la review (elle reste lisible, mais close).
    #[tauri::command]
    pub fn review_cancel(app: AppHandle, author_id: String) -> Result<Review, String> {
        let mut r = load(&app, &author_id)?;
        r.phase = Phase::Cancelled;
        save(&app, r)
    }

    /// Change la changelist relue (p4).
    #[tauri::command]
    pub fn review_set_change(app: AppHandle, author_id: String, change: String) -> Result<Review, String> {
        let mut r = load(&app, &author_id)?;
        r.change = Some(change);
        save(&app, r)
    }

    /// Message de commit ou description de changelist, modifié par l'utilisateur.
    #[tauri::command]
    pub fn review_set_commit_message(app: AppHandle, author_id: String, message: String) -> Result<Review, String> {
        let mut r = load(&app, &author_id)?;
        r.commit_message = Some(message).filter(|m| !m.trim().is_empty());
        save(&app, r)
    }

    /// Demande du message de commit à taper chez l'auteur.
    #[tauri::command]
    pub fn review_commit_request(app: AppHandle, author_id: String) -> Result<String, String> {
        let r = load(&app, &author_id)?;
        Ok(exchange::commit_request(r.change.is_some()))
    }

    /// Lit la réponse de l'auteur à la demande de message de commit et l'enregistre. `None` :
    /// réponse pas encore écrite.
    #[tauri::command(async)]
    pub fn review_commit_read(app: AppHandle, author_id: String, prompt: String) -> Result<Option<Review>, String> {
        let mut r = load(&app, &author_id)?;
        let Some(reply) = last_reply(&app, &r.author_id, &r.cwd, &prompt) else { return Ok(None) };
        r.commit_message = Some(exchange::clean_commit_message(&reply)).filter(|m| !m.is_empty());
        save(&app, r).map(Some)
    }

    /// Racine des chemins de la changelist cible (racine git, ou dossier du projet en p4).
    fn root(app: &AppHandle, r: &Review) -> std::path::PathBuf {
        vcs::commands::repo(app, &r.cwd).root
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Commented {
        pub review: Review,
        pub thread_id: String,
    }

    /// Nouveau commentaire de l'utilisateur sur `file` (lignes du nouveau fichier, ou le fichier
    /// entier). Le message à taper chez l'auteur s'obtient avec `review_thread_prompt`.
    #[tauri::command]
    pub fn review_add_comment(app: AppHandle, author_id: String, file: String, lines: Option<(u32, u32)>, text: String) -> Result<Commented, String> {
        let mut r = load(&app, &author_id)?;
        let id = threads::add_comment(&mut r, &file, lines, &text, now());
        let base = root(&app, &r);
        threads::fill_anchors(&mut r, |p| threads::file_lines(&base, p));
        Ok(Commented { review: save(&app, r)?, thread_id: id })
    }

    /// Réponse de l'utilisateur dans un fil.
    #[tauri::command]
    pub fn review_reply(app: AppHandle, author_id: String, thread_id: String, text: String) -> Result<Review, String> {
        let mut r = load(&app, &author_id)?;
        if !threads::reply(&mut r, &thread_id, &text, now()) {
            return Err(ui_err("review.threadNotFound", json!({})));
        }
        save(&app, r)
    }

    /// Message à taper chez l'auteur pour un fil.
    #[tauri::command]
    pub fn review_thread_prompt(app: AppHandle, author_id: String, thread_id: String) -> Result<String, String> {
        let mut r = load(&app, &author_id)?;
        let t = r.thread_mut(&thread_id).ok_or_else(|| ui_err("review.threadNotFound", json!({})))?;
        Ok(threads::author_prompt(t))
    }

    /// Fin du tour de l'auteur pour un fil : enregistre sa réponse. `false` : pas encore écrite.
    #[tauri::command(async)]
    pub fn review_thread_reply_read(app: AppHandle, author_id: String, thread_id: String, prompt: String) -> Result<bool, String> {
        let mut r = load(&app, &author_id)?;
        let Some(reply) = last_reply(&app, &r.author_id, &r.cwd, &prompt) else { return Ok(false) };
        threads::record_author_reply(&mut r, &thread_id, &reply, now());
        save(&app, r)?;
        Ok(true)
    }

    /// Résout ou rouvre un fil.
    #[tauri::command]
    pub fn review_set_resolved(app: AppHandle, author_id: String, thread_id: String, resolved: bool) -> Result<Review, String> {
        let mut r = load(&app, &author_id)?;
        threads::set_resolved(&mut r, &thread_id, resolved);
        save(&app, r)
    }

    /// Ré-ancre les fils sur le code actuel (après une correction de l'auteur). `files` : chemins
    /// de la changelist cible.
    #[tauri::command(async)]
    pub fn review_reanchor(app: AppHandle, author_id: String, files: Vec<String>) -> Result<Review, String> {
        let mut r = load(&app, &author_id)?;
        let base = root(&app, &r);
        threads::fill_anchors(&mut r, |p| threads::file_lines(&base, p));
        if threads::reanchor(&mut r, &files, |p| threads::file_lines(&base, p)) {
            return save(&app, r);
        }
        Ok(r)
    }

    /// « Repasser par le reviewer » : la boucle reprend avec les fils encore ouverts (réponses
    /// de l'auteur, commentaires de l'utilisateur). Renvoie le message de suite au reviewer.
    #[tauri::command(async)]
    pub fn review_resume_loop(app: AppHandle, author_id: String) -> Result<String, String> {
        let mut r = load(&app, &author_id)?;
        if r.phase != Phase::Diff {
            return Err(ui_err("review.notInDiff", json!({})));
        }
        for t in &mut r.threads {
            t.pending_for_reviewer = t.status == state::ThreadStatus::Open && t.messages.last().is_some_and(|m| m.speaker != state::Speaker::Reviewer);
        }
        r.phase = Phase::Loop;
        r.stop_reason = None;
        r.iteration = 0;
        r.max_iterations = settings(&app).max_iterations.max(1);
        let (diff, _, _) = write_diff(&app, &r, 1)?;
        let msg = exchange::reviewer_followup(&r, &diff);
        save(&app, r)?;
        Ok(msg)
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Approved {
        pub review: Review,
        /// Sortie des commandes (commit, push ou submit).
        pub output: String,
    }

    /// « Approuver » : pousse (git) ou soumet (p4) la changelist cible avec `message`, par le
    /// logiciel (ADR 0005), puis clôt la review. Erreur : sortie brute, la review reste ouverte.
    #[tauri::command(async)]
    pub fn review_approve(app: AppHandle, author_id: String, message: String) -> Result<Approved, String> {
        let mut r = load(&app, &author_id)?;
        if r.phase != Phase::Diff {
            return Err(ui_err("review.notInDiff", json!({})));
        }
        let repo = vcs::commands::repo(&app, &r.cwd);
        let output = vcs::approve(&repo, r.change.as_deref(), &message)?;
        // La changelist de conversation soumise est oubliée : la prochaine modification en crée une.
        let dir = app_dir(&app);
        if r.change.is_some() && vcs::changelist::changelist_of(&dir, &author_id) == r.change {
            vcs::changelist::forget(&dir, &author_id);
        }
        r.commit_message = Some(message).filter(|m| !m.trim().is_empty());
        r.phase = Phase::Approved;
        Ok(Approved { review: save(&app, r)?, output })
    }

    /// Message à taper chez l'auteur après un échec de push ou de submit.
    #[tauri::command]
    pub fn review_push_error_prompt(app: AppHandle, author_id: String, output: String) -> Result<String, String> {
        let r = load(&app, &author_id)?;
        Ok(exchange::push_error(r.change.is_some(), &output))
    }

    /// Arguments de lancement du reviewer de la review de `author_id` (voir
    /// [`super::reviewer_args`]).
    pub fn launch_args(app: &AppHandle, author_id: &str) -> Result<Vec<String>, String> {
        let r = load(app, author_id)?;
        Ok(super::reviewer_args(&settings(app), &r))
    }
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_and_old_config() {
        let s: ReviewSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(s, ReviewSettings::default());
        assert!(!s.enabled);
        assert_eq!(s.max_iterations, 3);
        let m: Modules = serde_json::from_str("{}").unwrap();
        assert_eq!(m.review, ReviewSettings::default());
    }

    #[test]
    fn pitch_and_model_per_project() {
        let mut s = ReviewSettings::default();
        assert_eq!(s.pitch_for("p"), DEFAULT_PITCH);
        s.base_pitch = Some("  ".into());
        assert_eq!(s.pitch_for("p"), DEFAULT_PITCH);
        s.base_pitch = Some("Base".into());
        s.model = Some("sonnet".into());
        s.projects.insert("p".into(), ReviewProjectSettings { pitch_addition: Some("Unreal : pas de new.".into()), model: Some(" opus ".into()) });
        assert_eq!(s.pitch_for("p"), "Base\n\nPropre à ce projet :\nUnreal : pas de new.");
        assert_eq!(s.pitch_for("q"), "Base");
        assert_eq!(s.model_for("p").as_deref(), Some("opus"));
        assert_eq!(s.model_for("q").as_deref(), Some("sonnet"));
    }
}


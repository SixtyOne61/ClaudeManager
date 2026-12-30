//! Module Review : relecture du travail d'une conversation (l'**auteur**) par une conversation
//! **reviewer** en lecture seule, puis par l'utilisateur, avant de pousser. Voir
//! `.scratch/review/spec.md`, ADR 0004 et 0005.

pub mod agents;
pub mod check;
pub mod exchange;
pub mod interdiff;
pub mod request;
pub mod state;
pub mod threads;

use serde::{Deserialize, Serialize};
use std::collections::HashMap;

/// Pitch de base du reviewer, quand l'utilisateur n'en a pas choisi d'autre.
pub const DEFAULT_PITCH: &str = "Tu es le reviewer d'un changement de code écrit par un autre agent (l'auteur). Relis-le comme un développeur senior exigeant mais pragmatique :
- conformité à la demande : le changement fait-il ce que l'utilisateur a demandé, sans plus ni moins (oubli, périmètre dépassé, mauvaise interprétation) ;
- correction : bugs, cas limites, erreurs non gérées, concurrence, fuites ;
- conception : le code est-il à la bonne place, simple, cohérent avec le reste du dépôt ;
- lisibilité : noms, commentaires utiles, code mort ;
- sécurité et performances quand c'est pertinent ;
- tests : ce qui change est-il vérifié.
Lis le code autour du diff pour juger en contexte. Ne signale que ce qui mérite d'être changé, sans pinaillage de style déjà couvert par les outils. Sois précis : fichier, lignes, problème, correction proposée.
Avant de signaler un bug, vérifie-le en lisant le code concerné (appelants, types, tests). N'affirme rien que tu n'as pas vérifié.
`blocking` est réservé aux bugs, aux pertes de données, aux failles et aux écarts avec la demande, jamais au style.
Aucune remarque est une réponse valable.
Au plus 10 remarques par passage, classées de la plus grave à la moins grave.";

/// Modèle du reviewer quand ni le projet ni le réglage général n'en choisissent : un modèle fort,
/// souvent différent de celui de l'auteur (d'autres angles morts). L'alias `opus` : Claude Code
/// le résout vers le dernier Opus de l'abonnement, sans constante à suivre à chaque sortie.
pub const DEFAULT_REVIEWER_MODEL: &str = "opus";

/// Titre de l'ajout du projet au pitch.
const PROJECT_HEADING: &str = "Propre à ce projet :";

/// Itérations reviewer ↔ auteur par défaut.
pub const DEFAULT_MAX_ITERATIONS: u32 = 3;

/// Niveaux acceptés par `claude --effort`.
pub const EFFORTS: [&str; 5] = ["low", "medium", "high", "xhigh", "max"];

/// Réglages du module Review (`Config::modules.review`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct ReviewSettings {
    /// Module activé : `/pair-review` est intercepté et l'onglet Review apparaît dans les réglages.
    pub enabled: bool,
    /// Pitch de base (`None` : [`DEFAULT_PITCH`]).
    pub base_pitch: Option<String>,
    pub max_iterations: u32,
    /// Modèle du reviewer (`--model`) ; `None` : [`DEFAULT_REVIEWER_MODEL`].
    pub model: Option<String>,
    /// Niveau d'effort du reviewer (`--effort`, voir [`EFFORTS`]) ; `None` : celui de Claude Code.
    pub effort: Option<String>,
    pub projects: HashMap<String, ReviewProjectSettings>,
}

impl Default for ReviewSettings {
    fn default() -> Self {
        Self { enabled: false, base_pitch: None, max_iterations: DEFAULT_MAX_ITERATIONS, model: None, effort: None, projects: HashMap::new() }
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
    /// Commande de vérification (`cargo test`, `npm run check`…) lancée par l'app avant chaque
    /// message au reviewer, qui en reçoit le résultat.
    pub check_command: Option<String>,
}

impl ReviewSettings {
    /// Pitch complet pour un projet : pitch de base, puis l'ajout du projet.
    pub fn pitch_for(&self, project_key: &str) -> String {
        let base = self.base_pitch.as_deref().map(str::trim).filter(|s| !s.is_empty()).unwrap_or(DEFAULT_PITCH);
        match self.addition_for(project_key) {
            Some(extra) => format!("{base}\n\n{PROJECT_HEADING}\n{extra}"),
            None => base.to_string(),
        }
    }

    fn addition_for(&self, project_key: &str) -> Option<&str> {
        self.projects.get(project_key).and_then(|p| p.pitch_addition.as_deref()).map(str::trim).filter(|s| !s.is_empty())
    }

    /// Consigne du premier message au reviewer. Sans agent : [`Self::pitch_for`]. Avec un agent
    /// (reviewer spécialisé), sa consigne est son prompt système : seul l'ajout du projet est
    /// envoyé, vide s'il n'y en a pas.
    pub fn reviewer_pitch(&self, project_key: &str, agent: Option<&str>) -> String {
        if agent.is_none() {
            return self.pitch_for(project_key);
        }
        self.addition_for(project_key).map(|extra| format!("{PROJECT_HEADING}\n{extra}")).unwrap_or_default()
    }

    pub fn check_command_for(&self, project_key: &str) -> Option<String> {
        self.projects.get(project_key).and_then(|p| p.check_command.as_deref()).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
    }

    /// Modèle du reviewer pour un projet : celui du projet, sinon le réglage général, sinon
    /// [`DEFAULT_REVIEWER_MODEL`].
    pub fn model_for(&self, project_key: &str) -> String {
        let clean = |m: Option<&String>| m.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
        clean(self.projects.get(project_key).and_then(|p| p.model.as_ref()))
            .or_else(|| clean(self.model.as_ref()))
            .unwrap_or_else(|| DEFAULT_REVIEWER_MODEL.to_string())
    }

    /// Effort choisi, s'il est connu : une autre valeur (configuration modifiée à la main) est
    /// ignorée.
    fn effort(&self) -> Option<&str> {
        self.effort.as_deref().map(str::trim).filter(|e| EFFORTS.contains(e))
    }
}

/// Seuls outils intégrés donnés au reviewer (`claude --tools`) : une liste blanche de lecture.
/// Pas de shell, d'écriture, d'`Agent` (un sous-agent aurait Edit et Bash) ni d'accès au web.
pub const REVIEWER_TOOLS: &str = "Read,Grep,Glob";

/// Arguments ajoutés au lancement de la conversation reviewer : modèle, outils de lecture
/// seulement et aucun serveur MCP (`--strict-mcp-config` sans `--mcp-config` : ni outils MCP
/// qui écrivent, ni leurs définitions chargées à chaque tour). Vérifié sur Claude Code 2.1.333.
/// Le diff lui est donné dans ses messages : pas de `--add-dir` vers un dossier hors du dépôt,
/// qui ferait poser à Claude Code une question de confiance à chaque lancement.
///
/// Reviewer spécialisé (`review.agent`) : `--agent <nom>`, sans `--model` si l'agent déclare un
/// modèle (`agent_model`, sinon `--model` le remplacerait) ; de même pour `--effort` et
/// `agent_effort`. Sans effort choisi, pas de `--effort`. `--tools` et `--strict-mcp-config`
/// restent : Claude Code ne garde que les outils présents dans les deux listes, quoi que
/// déclare l'agent.
pub fn reviewer_args(settings: &ReviewSettings, review: &state::Review, agent_model: Option<&str>, agent_effort: Option<&str>) -> Vec<String> {
    let mut args = Vec::new();
    let agent = review.agent.as_deref().filter(|a| !a.is_empty());
    if let Some(agent) = agent {
        args.extend(["--agent".to_string(), agent.to_string()]);
    }
    let declared = |v: Option<&str>| agent.is_some() && v.is_some_and(|v| !v.trim().is_empty());
    if !declared(agent_model) {
        args.extend(["--model".to_string(), settings.model_for(&review.project_key)]);
    }
    if let Some(effort) = settings.effort().filter(|_| !declared(agent_effort)) {
        args.extend(["--effort".to_string(), effort.to_string()]);
    }
    // Forme `--tools=…` : l'option accepte plusieurs valeurs et avalerait l'argument suivant.
    args.push(format!("--tools={REVIEWER_TOOLS}"));
    args.push("--strict-mcp-config".to_string());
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

    /// Modèle du reviewer par défaut (affiché quand le champ est vide).
    #[tauri::command]
    pub fn review_default_model() -> &'static str {
        super::DEFAULT_REVIEWER_MODEL
    }

    /// Reviewers spécialisés possibles pour une conversation dans `cwd` (agents personnels,
    /// puis du projet), y compris les masqués et ceux en erreur. Lecture seule.
    #[tauri::command(async)]
    pub fn list_reviewer_agents(app: AppHandle, cwd: Option<String>) -> Vec<super::agents::ReviewerAgent> {
        reviewer_agents(&app, cwd.as_deref().unwrap_or(""))
    }

    fn claude_dir(app: &AppHandle) -> std::path::PathBuf {
        app.state::<crate::AppState>().paths.claude_projects.parent().map(std::path::Path::to_path_buf).unwrap_or_default()
    }

    fn reviewer_agents(app: &AppHandle, cwd: &str) -> Vec<super::agents::ReviewerAgent> {
        let cwd_path = Some(std::path::Path::new(cwd)).filter(|p| !cwd.is_empty() && p.is_dir());
        super::agents::discover(&claude_dir(app), cwd_path)
    }

    /// Workspace p4 du dossier `path` (préférences du projet de ce dossier comprises), sinon
    /// `None` : en git ou sans gestion de versions, un fichier d'agent est seulement écrit.
    /// Dossier absent (`.claude/agents` à créer) : son premier parent existant.
    /// Erreur : voir [`vcs::detect`].
    pub(crate) fn p4_repo(app: &AppHandle, path: &std::path::Path) -> Result<Option<vcs::Repo>, String> {
        let Some(dir) = std::iter::successors(Some(path), |d| d.parent()).find(|d| d.is_dir()) else { return Ok(None) };
        let repo = vcs::commands::repo(app, &dir.to_string_lossy())?;
        Ok((repo.kind == Kind::P4).then_some(repo))
    }

    /// Fichier d'agent ouvert dans l'éditeur des reviewers : champs et empreinte du contenu.
    #[tauri::command(async)]
    pub fn read_reviewer_agent(path: String) -> Result<super::agents::OpenedAgent, String> {
        super::agents::open(std::path::Path::new(&path))
    }

    /// Enregistre un reviewer (ADR 0010) : création (`original_path` absent) dans `location`
    /// (`.claude/agents` de `cwd` pour le projet), ou modification d'`original_path`, refusée si
    /// le fichier n'a plus l'empreinte `fingerprint`. Renommer = nouveau fichier, ancien supprimé.
    /// En p4 : ouvert dans la changelist par défaut (voir [`super::agents::apply_save`]).
    #[tauri::command(async)]
    pub fn save_reviewer_agent(
        app: AppHandle,
        location: super::agents::Location,
        cwd: Option<String>,
        original_path: Option<String>,
        fields: super::agents::AgentFields,
        fingerprint: Option<String>,
    ) -> Result<super::agents::Saved, String> {
        let cwd = cwd.filter(|c| !c.is_empty()).map(std::path::PathBuf::from);
        let original = original_path.filter(|p| !p.is_empty()).map(std::path::PathBuf::from);
        let plan = super::agents::plan_save(&claude_dir(&app), location, cwd.as_deref(), original.as_deref(), &fields, fingerprint.as_deref())?;
        // Agent du projet : le dossier du projet, pour que ses préférences (gestion de versions
        // forcée) s'appliquent ; agent personnel : son dossier.
        let vcs_dir = match (location, &cwd) {
            (super::agents::Location::Project, Some(cwd)) => cwd.clone(),
            _ => plan.target.parent().map(std::path::Path::to_path_buf).unwrap_or_default(),
        };
        let repo = p4_repo(&app, &vcs_dir)?;
        let p4 = repo.as_ref().map(super::agents::RepoP4);
        super::agents::apply_save(&plan, p4.as_ref().map(|p| p as &dyn super::agents::P4))
    }

    /// Supprime un reviewer s'il a toujours l'empreinte `fingerprint` (p4 : `p4 delete` dans la
    /// changelist par défaut).
    #[tauri::command(async)]
    pub fn delete_reviewer_agent(app: AppHandle, path: String, fingerprint: String) -> Result<super::agents::VcsReport, String> {
        let path = std::path::PathBuf::from(path);
        let repo = path.parent().map(|dir| p4_repo(&app, dir)).transpose()?.flatten();
        let p4 = repo.as_ref().map(super::agents::RepoP4);
        super::agents::delete(&path, &claude_dir(&app), &fingerprint, p4.as_ref().map(|p| p as &dyn super::agents::P4))
    }

    /// « Ouvrir le fichier » de l'éditeur des reviewers : l'application par défaut du système,
    /// seulement pour un fichier d'agent (dossier d'agents personnel ou `.claude/agents`).
    #[tauri::command]
    pub fn open_reviewer_agent(app: AppHandle, path: String) -> Result<(), String> {
        use tauri_plugin_opener::OpenerExt;
        let p = std::path::Path::new(&path);
        if super::agents::writable_location(p, &claude_dir(&app)).is_none() {
            return Err(ui_err("review.agentOutside", json!({ "path": path })));
        }
        if !p.is_file() {
            return Err(ui_err("review.agentReadFailed", json!({ "path": path, "detail": "not found" })));
        }
        app.opener().open_path(path, None::<&str>).map_err(|e| e.to_string())
    }

    /// Reviewer spécialisé utilisable de ce nom (ni masqué, ni en erreur), comparé tel quel.
    fn usable_agent(app: &AppHandle, cwd: &str, name: &str) -> Result<super::agents::ReviewerAgent, String> {
        let usable: Vec<_> = reviewer_agents(app, cwd).into_iter().filter(super::agents::ReviewerAgent::usable).collect();
        match usable.iter().find(|a| a.name == name) {
            Some(a) => Ok(a.clone()),
            None => {
                let names: Vec<&str> = usable.iter().map(|a| a.name.as_str()).collect();
                let key = if names.is_empty() { "review.unknownAgentNone" } else { "review.unknownAgent" };
                Err(ui_err(key, json!({ "name": name, "names": names.join(", ") })))
            }
        }
    }

    fn app_dir(app: &AppHandle) -> std::path::PathBuf {
        app.state::<crate::AppState>().paths.app_dir.clone()
    }

    fn settings(app: &AppHandle) -> super::ReviewSettings {
        app.state::<crate::AppState>().config.lock().unwrap().modules.review.clone()
    }

    fn now() -> u64 {
        crate::fsutil::now_ms()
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

    /// Calcule le diff de la changelist cible et le garde comme nouvel instantané
    /// `diff-<n>.diff` (`Review::snapshot`), celui qu'on envoie au reviewer. Renvoie le diff et
    /// le nombre de fichiers.
    fn write_diff(app: &AppHandle, r: &mut Review) -> Result<(String, usize), String> {
        let repo = vcs::commands::repo(app, &r.cwd)?;
        let files = match r.ticket_only {
            Some(true) => vcs::files(&repo, r.change.as_deref(), &vcs::commands::ticket_scope(app, &r.author_id, &r.cwd)),
            _ if r.queue => vcs::files(&repo, r.change.as_deref(), &vcs::Scope::Uncommitted),
            _ => vcs::files(&repo, r.change.as_deref(), &vcs::Scope::All),
        }?;
        let dir = state::work_dir(&app_dir(app), &r.author_id)?;
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        r.snapshot += 1;
        let text = vcs::full_diff(&files);
        std::fs::write(dir.join(format!("diff-{}.diff", r.snapshot)), &text).map_err(|e| e.to_string())?;
        Ok((text, files.len()))
    }

    /// Instantané `diff-<n>.diff` de cette review, s'il existe encore.
    fn read_snapshot(app: &AppHandle, r: &Review, n: u32) -> Option<String> {
        if n == 0 {
            return None;
        }
        std::fs::read_to_string(state::work_dir(&app_dir(app), &r.author_id).ok()?.join(format!("diff-{n}.diff"))).ok()
    }

    /// Début du `.jsonl` relu pour retrouver la demande initiale quand `read_chunk` n'en a lu
    /// que la fin (gros fichier).
    const REQUEST_HEAD_BYTES: u64 = 1024 * 1024;

    /// Demande de l'utilisateur à l'auteur, extraite de son `.jsonl` (section du message au
    /// reviewer, vide si aucune).
    fn request_section(app: &AppHandle, r: &Review) -> String {
        let state = app.state::<crate::AppState>();
        let Some(path) = crate::conversation::locate(state.scanner.root(), &r.author_id, Some(&r.cwd)) else { return String::new() };
        let chunk = crate::conversation::read_chunk(&path, 0, 0);
        let head = if chunk.head_skipped { crate::conversation::read_head(&path, REQUEST_HEAD_BYTES) } else { Vec::new() };
        super::request::section(&super::request::user_request(&head, &chunk.entries))
    }

    /// Lance la commande de vérification du projet, s'il en a une, et renvoie la section du
    /// message au reviewer (vide sans commande, ou si la vérification a été interrompue).
    fn check_section(app: &AppHandle, r: &Review) -> String {
        let Some(command) = settings(app).check_command_for(&r.project_key) else { return String::new() };
        let outcome = super::check::run(&r.author_id, &command, std::path::Path::new(&r.cwd), super::check::TIMEOUT);
        super::check::report(&command, &outcome)
    }

    /// Changelist relue en p4 : la changelist de conversation ; à défaut (conversation commencée
    /// avant le module, changelist faite à la main), celle où sont ouverts les fichiers que la
    /// conversation a modifiés, par ses outils d'édition ou ses propres commandes p4,
    /// qui devient sa changelist de conversation ; à défaut `default`.
    /// Une changelist de conversation vide (fichiers déplacés à la main dans une autre), supprimée
    /// ou soumise depuis : la recherche par fichiers prend le relais, et la changelist trouvée
    /// devient celle de la conversation. Supprimée ou soumise et rien trouvé : elle est oubliée.
    fn target_changelist(app: &AppHandle, author_id: &str, cwd: &str, repo: &vcs::Repo) -> String {
        let dir = app_dir(app);
        let stored = vcs::changelist::changelist_of(&dir, author_id);
        let mut stored_pending = false;
        if let Some(c) = &stored {
            match vcs::p4::is_pending(repo, c) {
                // p4 ne répond pas : la suite échouera de toute façon, avec son message.
                None => return c.clone(),
                Some(true) if vcs::p4::has_opened(repo, c) != Some(false) => return c.clone(),
                Some(pending) => stored_pending = pending,
            }
        }
        let state = app.state::<crate::AppState>();
        let found = crate::conversation::locate(state.scanner.root(), author_id, Some(cwd))
            .and_then(|t| vcs::changelist::find(repo, &t));
        match (found, stored) {
            (Some(c), _) if c != "default" => {
                vcs::changelist::adopt(&dir, author_id, cwd, repo, &c);
                c
            }
            (Some(c), _) => c,
            // Changelist de conversation vide et fichiers introuvables : elle reste la sienne.
            (None, Some(c)) if stored_pending => c,
            (None, Some(_)) => {
                vcs::changelist::forget(&dir, author_id);
                "default".into()
            }
            (None, None) => "default".into(),
        }
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Started {
        pub review: Review,
        pub config: crate::config::Config,
    }

    /// `/pair-review` : prépare une review du travail de `author_id` (diff de la changelist
    /// cible, premier instantané), la conversation reviewer `reviewer_id` étant lancée ensuite
    /// par l'interface avec [`review_first_message`].
    /// `agent` : reviewer spécialisé (`/pair-review <nom>`), refusé s'il n'est pas utilisable.
    /// `queue` : review de la file du Chantier (voir [`Review::queue`]).
    #[tauri::command(async)]
    pub fn review_start(
        app: AppHandle,
        author_id: String,
        reviewer_id: String,
        cwd: String,
        project_key: String,
        agent: Option<String>,
        queue: Option<bool>,
    ) -> Result<Started, String> {
        crate::actions::validate_session_id(&reviewer_id)?;
        // Avant d'enregistrer la review : sinon elle resterait active sans que sa boucle parte.
        app.state::<crate::AppState>().config_file.check_writable()?;
        let settings = settings(&app);
        if !settings.enabled {
            return Err(ui_err("review.disabled", json!({})));
        }
        if let Some(existing) = state::load(&app_dir(&app), &author_id).filter(Review::is_active) {
            return Err(ui_err(if existing.phase == Phase::Loop { "review.alreadyRunning" } else { "review.alreadyOpen" }, json!({})));
        }
        super::check::reset(&author_id);
        let agent = agent.map(|a| a.trim().to_string()).filter(|a| !a.is_empty());
        if let Some(name) = &agent {
            usable_agent(&app, &cwd, name)?;
        }
        let repo = vcs::commands::repo(&app, &cwd)?;
        let change = (repo.kind == Kind::P4).then(|| target_changelist(&app, &author_id, &cwd, &repo));
        let queue = queue.unwrap_or(false);
        // Changelist partagée entre tickets : seul le travail de celui-ci est relu. Lancé dans une
        // changelist encore vide, le ticket y est seul : la review reste celle de la changelist,
        // et peut être approuvée.
        let ticket_only = change
            .as_deref()
            .and_then(|c| Some((c, vcs::ticket::base_of(&app_dir(&app), &author_id)?)))
            .filter(|(c, base)| queue || base.had_files_in(c))
            .map(|_| true);
        let mut review = Review {
            author_id: author_id.clone(),
            reviewer_id: reviewer_id.clone(),
            cwd: cwd.clone(),
            project_key: project_key.clone(),
            agent,
            change,
            queue,
            ticket_only,
            phase: Phase::Loop,
            max_iterations: settings.max_iterations.max(1),
            started_at: now(),
            ..Default::default()
        };
        // Diffs d'une review précédente restés sur le disque (close avant qu'on les supprime).
        state::clear_work_dir(&app_dir(&app), &author_id);
        let (_, count) = write_diff(&app, &mut review)?;
        if count == 0 {
            return Err(ui_err("review.nothingToReview", json!({})));
        }
        let review = save(&app, review)?;
        let state = app.state::<crate::AppState>();
        let config = {
            let mut cfg = state.config.lock().unwrap();
            super::place_after(&mut cfg, &author_id, &reviewer_id);
            state.save_config(&cfg)?;
            cfg.clone()
        };
        Ok(Started { review, config })
    }

    /// Premier message au reviewer : pitch, demande de l'utilisateur, résultat de la
    /// vérification (lancée ici, si le projet en a une) et diff du premier instantané.
    #[tauri::command(async)]
    pub fn review_first_message(app: AppHandle, author_id: String) -> Result<String, String> {
        let mut r = load(&app, &author_id)?;
        // Instantané disparu : on le refait plutôt que d'envoyer un diff vide.
        let diff = match read_snapshot(&app, &r, r.snapshot) {
            Some(d) => d,
            None => {
                let (d, _) = write_diff(&app, &mut r)?;
                r = save(&app, r)?;
                d
            }
        };
        let binaries = super::interdiff::binaries(&diff);
        let root = root(&app, &r).to_string_lossy().to_string();
        let context = [request_section(&app, &r), check_section(&app, &r)];
        let pitch = settings(&app).reviewer_pitch(&r.project_key, r.agent.as_deref());
        Ok(exchange::reviewer_first(&pitch, &root, &context, &diff, &binaries))
    }

    /// « Interrompre » : arrête la vérification en cours, s'il y en a une.
    #[tauri::command]
    pub fn review_cancel_check(author_id: String) {
        super::check::cancel(&author_id);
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
    pub(crate) fn last_reply(app: &AppHandle, session_id: &str, cwd: &str, prompt: &str) -> Option<String> {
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
        Verdict { approved: bool, open: usize, review: Box<Review> },
    }

    /// Fin d'un tour du reviewer : lit son verdict et l'applique aux fils.
    #[tauri::command(async)]
    pub fn review_reviewer_turn(app: AppHandle, author_id: String, prompt: String) -> Result<ReviewerTurn, String> {
        let mut r = load(&app, &author_id)?;
        let Some(reply) = last_reply(&app, &r.reviewer_id, &r.cwd, &prompt) else { return Ok(ReviewerTurn::NoReply) };
        let Some(v) = exchange::parse_verdict(&reply) else { return Ok(ReviewerTurn::Invalid) };
        exchange::apply_verdict(&mut r, &v, now());
        // Diff approuvé : la fenêtre de diff signalera ce qui change ensuite.
        if v.approved() {
            r.approved_snapshot = Some(r.snapshot);
        }
        let base = root(&app, &r);
        threads::fill_anchors(&mut r, |p| threads::file_lines(&base, p));
        let open = r.open_count();
        let review = save(&app, r)?;
        Ok(ReviewerTurn::Verdict { approved: v.approved(), open, review: Box::new(review) })
    }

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

    /// Itération suivante : vérification, nouvel instantané et message de suite au reviewer,
    /// avec seulement ce qui a changé depuis le diff qu'il a relu.
    #[tauri::command(async)]
    pub fn review_reviewer_followup(app: AppHandle, author_id: String) -> Result<String, String> {
        let mut r = load(&app, &author_id)?;
        r.iteration += 1;
        let check = check_section(&app, &r);
        let previous = read_snapshot(&app, &r, r.snapshot);
        let (diff, _) = write_diff(&app, &mut r)?;
        let msg = exchange::reviewer_followup(&r, &[check], &exchange::followup_diff(previous.as_deref(), &diff));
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

    /// Coût d'une review : jetons du reviewer et de l'auteur depuis `/pair-review`.
    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct ReviewCost {
        pub reviewer: crate::usage::Tokens,
        pub author: crate::usage::Tokens,
        /// Passages du reviewer dans la boucle en cours (ou la dernière) ; 0 s'il n'a pas répondu.
        pub iterations: u32,
    }

    /// Jetons consommés par le reviewer et par l'auteur depuis le lancement de la review
    /// (somme des `usage` de leurs réponses écrites après `started_at`, sous-agents compris).
    #[tauri::command(async)]
    pub fn review_cost(app: AppHandle, author_id: String) -> Result<ReviewCost, String> {
        let r = load(&app, &author_id)?;
        let state = app.state::<crate::AppState>();
        let cache = app.state::<crate::usage::UsageCache>();
        let tokens = |id: &str| {
            crate::conversation::locate(state.scanner.root(), id, Some(&r.cwd))
                .map(|path| cache.tokens_since(&path, r.started_at))
                .unwrap_or_default()
        };
        let reviewer = tokens(&r.reviewer_id);
        let author = tokens(&r.author_id);
        let iterations = if reviewer == crate::usage::Tokens::default() { 0 } else { r.iteration + 1 };
        Ok(ReviewCost { reviewer, author, iterations })
    }

    /// Abandonne la review (elle reste lisible, mais close).
    #[tauri::command]
    pub fn review_cancel(app: AppHandle, author_id: String) -> Result<Review, String> {
        let mut r = load(&app, &author_id)?;
        r.phase = Phase::Cancelled;
        // Fichiers « avant » du diff externe : comme à l'approbation.
        let _ = vcs::external::clear_conversation(&author_id);
        state::clear_work_dir(&app_dir(&app), &author_id);
        save(&app, r)
    }

    /// Change la changelist relue (p4). `ticket_only` : seulement le travail du ticket (ignoré si
    /// la review n'est pas celle d'un ticket, voir [`Review::ticket_only`]).
    #[tauri::command]
    pub fn review_set_change(app: AppHandle, author_id: String, change: String, ticket_only: bool) -> Result<Review, String> {
        let mut r = load(&app, &author_id)?;
        r.change = Some(change);
        r.ticket_only = r.ticket_only.map(|_| ticket_only);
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
    /// Détection sans réponse à temps : le dossier du projet, plutôt que de perdre un verdict.
    fn root(app: &AppHandle, r: &Review) -> std::path::PathBuf {
        vcs::commands::repo(app, &r.cwd).map_or_else(|_| r.cwd.clone().into(), |repo| repo.root)
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Commented {
        pub review: Review,
        pub thread_id: String,
    }

    /// Nouveau commentaire de l'utilisateur sur `file` (lignes du nouveau fichier, ou le fichier
    /// entier). Le message à taper chez l'auteur s'obtient avec `review_thread_prompt`.
    #[tauri::command(async)]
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
        if !threads::record_author_reply(&mut r, &thread_id, &reply, now()) {
            return Err(ui_err("review.threadNotFound", json!({})));
        }
        save(&app, r)?;
        Ok(true)
    }

    #[tauri::command]
    pub fn review_set_resolved(app: AppHandle, author_id: String, thread_id: String, resolved: bool) -> Result<Review, String> {
        let mut r = load(&app, &author_id)?;
        if !threads::set_resolved(&mut r, &thread_id, resolved) {
            return Err(ui_err("review.threadNotFound", json!({})));
        }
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
        super::check::reset(&author_id);
        for t in &mut r.threads {
            t.pending_for_reviewer = t.status == state::ThreadStatus::Open && t.messages.last().is_some_and(|m| m.speaker != state::Speaker::Reviewer);
        }
        r.phase = Phase::Loop;
        r.stop_reason = None;
        r.iteration = 0;
        r.max_iterations = settings(&app).max_iterations.max(1);
        // Le reviewer repasse : l'approbation précédente ne vaut plus.
        r.approved_snapshot = None;
        let mut r = save(&app, r)?;
        // Le terminal du reviewer a pu être relancé : demande et diff complets.
        let context = [request_section(&app, &r), check_section(&app, &r)];
        let (diff, _) = write_diff(&app, &mut r)?;
        let msg = exchange::reviewer_followup(&r, &context, &exchange::followup_diff(None, &diff));
        save(&app, r)?;
        Ok(msg)
    }

    /// Fichier affiché dans la fenêtre de diff (voir [`review_changed_since_approval`]).
    #[derive(serde::Deserialize)]
    pub struct ShownFile {
        pub path: String,
        #[serde(default)]
        pub diff: Option<String>,
    }

    /// Fichiers dont le diff a changé depuis l'approbation du reviewer (modifiés après sa
    /// dernière relecture) ; vide s'il n'a pas approuvé.
    #[tauri::command]
    pub fn review_changed_since_approval(app: AppHandle, author_id: String, files: Vec<ShownFile>) -> Result<Vec<String>, String> {
        let r = load(&app, &author_id)?;
        let Some(snapshot) = r.approved_snapshot.and_then(|n| read_snapshot(&app, &r, n)) else { return Ok(Vec::new()) };
        let current: Vec<(String, String)> = files.into_iter().filter_map(|f| Some((f.path, f.diff?))).collect();
        Ok(super::interdiff::changed_since(&snapshot, &current))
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
        // Review de la file du Chantier : c'est la file qui commit, rien n'est poussé ni soumis.
        if r.queue {
            return Err(ui_err("review.queueNoApprove", json!({})));
        }
        // Ce qui est soumis doit être ce qui est affiché (ADR 0005).
        if r.ticket_only == Some(true) {
            return Err(ui_err("review.ticketNoApprove", json!({})));
        }
        let repo = vcs::commands::repo(&app, &r.cwd)?;
        let output = vcs::approve(&repo, r.change.as_deref(), &message)?;
        // La changelist de conversation soumise est oubliée : la prochaine modification en crée une.
        let dir = app_dir(&app);
        if r.change.is_some() && vcs::changelist::changelist_of(&dir, &author_id) == r.change {
            vcs::changelist::forget(&dir, &author_id);
        }
        // Fichiers « avant » du diff externe : plus utiles une fois la review close (un fichier
        // encore tenu par un éditeur ouvert reste, le démarrage suivant le retentera).
        let _ = vcs::external::clear_conversation(&author_id);
        state::clear_work_dir(&dir, &author_id);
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
        // Agent introuvable depuis le lancement de la review : Claude Code refusera `--agent`,
        // l'erreur apparaît au démarrage du reviewer.
        let agent = r.agent.as_deref().and_then(|name| usable_agent(app, &r.cwd, name).ok());
        let (model, effort) = agent.map_or((None, None), |a| (a.model, a.effort));
        Ok(super::reviewer_args(&settings(app), &r, model.as_deref(), effort.as_deref()))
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
        let m: crate::config::Modules = serde_json::from_str("{}").unwrap();
        assert_eq!(m.review, ReviewSettings::default());
    }

    #[test]
    fn reviewer_is_read_only_without_mcp() {
        let r = state::Review { project_key: "p".into(), ..Default::default() };
        let args = reviewer_args(&ReviewSettings::default(), &r, None, None);
        assert_eq!(args, ["--model", DEFAULT_REVIEWER_MODEL, "--tools=Read,Grep,Glob", "--strict-mcp-config"]);
        assert!(!args.iter().any(|a| a.contains("disallowed") || a.contains("mcp-config=")));
    }

    #[test]
    fn reviewer_args_with_agent() {
        let s = ReviewSettings { model: Some("sonnet".into()), ..Default::default() };
        let r = state::Review { project_key: "p".into(), agent: Some("securite".into()), ..Default::default() };
        // L'agent déclare un modèle : pas de `--model`, qui le remplacerait.
        assert_eq!(reviewer_args(&s, &r, Some("haiku"), None), ["--agent", "securite", "--tools=Read,Grep,Glob", "--strict-mcp-config"]);
        // Sans modèle déclaré : celui des réglages.
        assert_eq!(reviewer_args(&s, &r, None, None), ["--agent", "securite", "--model", "sonnet", "--tools=Read,Grep,Glob", "--strict-mcp-config"]);
        assert_eq!(reviewer_args(&s, &r, Some(" "), None), reviewer_args(&s, &r, None, None));
        // Sans agent : un modèle d'agent n'a pas de sens, rien ne change.
        let plain = state::Review { project_key: "p".into(), ..Default::default() };
        assert_eq!(reviewer_args(&s, &plain, Some("haiku"), None), ["--model", "sonnet", "--tools=Read,Grep,Glob", "--strict-mcp-config"]);
    }

    #[test]
    fn reviewer_effort() {
        let effort_of = |s: &ReviewSettings, r: &state::Review, declared: Option<&str>| {
            let args = reviewer_args(s, r, None, declared);
            args.iter().position(|a| a == "--effort").map(|i| args[i + 1].clone())
        };
        let plain = state::Review::default();
        let agent = state::Review { agent: Some("securite".into()), ..Default::default() };
        let mut s = ReviewSettings::default();
        assert_eq!(effort_of(&s, &plain, None), None);
        s.effort = Some("medium".into());
        assert_eq!(effort_of(&s, &plain, None).as_deref(), Some("medium"));
        assert_eq!(effort_of(&s, &agent, None).as_deref(), Some("medium"));
        // L'agent déclare son effort : pas de `--effort`.
        assert_eq!(effort_of(&s, &agent, Some("high")), None);
        s.effort = Some("inconnu".into());
        assert_eq!(effort_of(&s, &plain, None), None);
    }

    #[test]
    fn default_pitch_guards_against_false_positives() {
        for needle in ["vérifie-le en lisant le code", "jamais au style", "Aucune remarque est une réponse valable", "Au plus 10 remarques", "conformité à la demande"] {
            assert!(DEFAULT_PITCH.contains(needle), "{needle}");
        }
    }

    #[test]
    fn pitch_and_model_per_project() {
        let mut s = ReviewSettings::default();
        assert_eq!(s.pitch_for("p"), DEFAULT_PITCH);
        s.base_pitch = Some("  ".into());
        assert_eq!(s.pitch_for("p"), DEFAULT_PITCH);
        s.base_pitch = Some("Base".into());
        s.model = Some("sonnet".into());
        s.projects.insert("p".into(), ReviewProjectSettings { pitch_addition: Some("Unreal : pas de new.".into()), model: Some(" opus ".into()), check_command: Some(" cargo test ".into()) });
        assert_eq!(s.check_command_for("p").as_deref(), Some("cargo test"));
        assert_eq!(s.check_command_for("q"), None);
        assert_eq!(s.pitch_for("p"), "Base\n\nPropre à ce projet :\nUnreal : pas de new.");
        assert_eq!(s.pitch_for("q"), "Base");
        assert_eq!(s.model_for("p"), "opus");
        assert_eq!(s.model_for("q"), "sonnet");
        s.model = Some("  ".into());
        assert_eq!(s.model_for("q"), DEFAULT_REVIEWER_MODEL);
        assert_eq!(ReviewSettings::default().model_for("p"), "opus");
    }
}


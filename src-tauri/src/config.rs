//! Données propres à l'application, dans `%APPDATA%\claude-manager\config.json`.
//!
//! Claude Code reste la source de vérité pour les projets et conversations ; ce fichier
//! ne contient que l'organisation personnelle : catégories, couleurs, noms d'affichage,
//! sections, préférences par conversation, projets créés depuis l'appli, liste des archives,
//! réglages des suggestions, liens des hand off (parente → suite) et hubs.

use crate::ui_error::ui_err;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Historique : 1 catégories, préférences de projet, archives ; 2 sections et préférences par
/// conversation ; 3 suggestions ; 4 hand off ; 5 hubs ; 6 modules et gestionnaire de versions
/// forcé ; 7 `skills` (racine) passe dans `modules.skills` (voir [`migrate`]). Toute autre
/// évolution ajoute des champs avec valeur par défaut : rien à convertir, la version ne change
/// pas (outils de diff externes, module Chantier…).
pub const CONFIG_VERSION: u32 = 7;

/// Une catégorie, avec la liste ordonnée des projets qu'elle contient.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Category {
    pub id: String,
    pub name: String,
    /// Couleur de fond (`#rrggbb`), ou `None` pour la couleur par défaut.
    pub color: Option<String>,
    /// Clés des projets (nom de dossier encodé), dans l'ordre d'affichage.
    pub project_keys: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectPrefs {
    pub display_name: Option<String>,
    pub color: Option<String>,
    /// Chemin du dossier, renseigné pour les projets créés depuis l'appli
    /// (ils n'ont pas encore de conversation, donc pas de `cwd` à lire).
    pub path: Option<String>,
    /// Sections du projet, dans l'ordre d'affichage. Les conversations absentes de toutes
    /// les sections sont dans la section par défaut (entrée réservée `default` de
    /// cette liste, qui ne garde que son nom, sa couleur, son repli et sa position).
    pub sections: Vec<Section>,
    /// Projet archivé : masqué de la barre latérale, ses conversations sont dans les archives.
    pub archived: Option<ProjectArchive>,
    /// « Ne plus demander pour ce projet » : pas de fenêtre proposant un worktree à la
    /// création d'une conversation (règle « worktree » des suggestions).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub no_worktree_offer: bool,
    /// Gestionnaire de versions choisi par l'utilisateur (`None` : détection automatique,
    /// voir vcs/mod.rs).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vcs: Option<crate::vcs::Kind>,
    /// Futurs prompts (liste « À lancer »), dans l'ordre d'affichage. Ils n'existent que
    /// dans ce projet : ils disparaissent avec lui (voir `prune_pending_prompts`).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub pending_prompts: Vec<PendingPrompt>,
    /// Outils de diff externes (diff graphique d'un binaire, par exemple un `.uasset`), dans
    /// l'ordre : le premier motif qui correspond au fichier l'emporte (voir [`tool_for`]).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub external_diff_tools: Vec<ExternalDiffTool>,
    /// Module Chantier : section de chaque lot, conversations de chaque ticket (voir chantier.rs).
    #[serde(skip_serializing_if = "crate::chantier::ProjectBoard::is_empty")]
    pub chantier: crate::chantier::ProjectBoard,
    /// Vérifications lancées par l'app en fin de tour (voir checks/mod.rs, ADR 0013).
    #[serde(skip_serializing_if = "crate::checks::ProjectChecks::is_empty")]
    pub checks: crate::checks::ProjectChecks,
}

/// Un outil de diff externe : motif glob sur le chemin relatif → ligne de commande avec
/// `{old}` et `{new}` (voir [`expand`]). Une commande qui lance UnrealEditor passe d'abord par
/// l'éditeur déjà ouvert (voir [`opens_unreal_editor`], ADR 0007).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct ExternalDiffTool {
    /// Glob sur le chemin relatif à la racine, séparateurs `/` : `*` (hors `/`), `?`, `**`
    /// (n'importe quelle profondeur). Un motif sans `/` porte sur le nom du fichier seul.
    pub pattern: String,
    /// Commande lancée ; si elle lance UnrealEditor, seulement quand aucun éditeur ouvert ne répond.
    pub command: String,
}

/// La commande lance-t-elle l'éditeur Unreal (`UnrealEditor.exe`, `UnrealEditor-Cmd.exe`…) ?
/// Alors le diff passe d'abord par l'éditeur déjà ouvert sur le projet du fichier (ADR 0007).
/// Seul le programme compte : premier mot, ou texte entre les premiers guillemets.
pub fn opens_unreal_editor(command: &str) -> bool {
    let command = command.trim_start();
    let program = match command.strip_prefix('"') {
        Some(rest) => rest.split('"').next().unwrap_or(""),
        None => command.split_whitespace().next().unwrap_or(""),
    };
    let name = program.rsplit(['/', '\\']).next().unwrap_or("");
    name.to_lowercase().starts_with("unrealeditor")
}

/// Premier outil dont le motif correspond à `rel_path` (séparateurs `\` ou `/`), sans
/// tenir compte de la casse sous Windows. Un motif vide ne correspond à rien.
pub fn tool_for<'a>(tools: &'a [ExternalDiffTool], rel_path: &str) -> Option<&'a ExternalDiffTool> {
    tools.iter().find(|t| glob_matches(&t.pattern, rel_path, cfg!(windows)))
}

/// Variables d'environnement qui portent les chemins « avant » et « après » à la commande d'un
/// outil de diff (voir [`expand`]).
pub const DIFF_OLD_VAR: &str = "CLAUDE_MANAGER_DIFF_OLD";
pub const DIFF_NEW_VAR: &str = "CLAUDE_MANAGER_DIFF_NEW";

/// Remplace `{old}` et `{new}` par la lecture, entre guillemets doubles, de [`DIFF_OLD_VAR`] et
/// [`DIFF_NEW_VAR`] (`%…%` pour `cmd`, `$…` pour `sh`) : le shell ne réinterprète pas la valeur
/// d'une variable, donc un nom de fichier n'est jamais évalué (`$(…)`, `%VAR%`).
pub fn expand(command: &str) -> String {
    let read = |var: &str| if cfg!(windows) { format!("\"%{var}%\"") } else { format!("\"${var}\"") };
    command.replace("{old}", &read(DIFF_OLD_VAR)).replace("{new}", &read(DIFF_NEW_VAR))
}

/// Glob minimal : `*`, `?`, `**` (zéro ou plusieurs dossiers). Sans `/` dans le motif, on
/// compare au nom du fichier seul (comme `*.uasset` dans un `.gitignore`).
pub fn glob_matches(pattern: &str, path: &str, ignore_case: bool) -> bool {
    let norm = |s: &str| {
        let s = s.trim().replace('\\', "/");
        let s = s.trim_start_matches("./").trim_start_matches('/').to_string();
        if ignore_case { s.to_lowercase() } else { s }
    };
    let pattern = norm(pattern);
    let path = norm(path);
    if pattern.is_empty() {
        return false;
    }
    let path = if pattern.contains('/') { path.as_str() } else { path.rsplit('/').next().unwrap_or("") };
    let pat: Vec<&str> = pattern.split('/').collect();
    let segs: Vec<&str> = path.split('/').collect();
    match_segments(&pat, &segs)
}

fn match_segments(pat: &[&str], segs: &[&str]) -> bool {
    match pat.split_first() {
        None => segs.is_empty(),
        Some((&"**", rest)) => (0..=segs.len()).any(|i| match_segments(rest, &segs[i..])),
        Some((p, rest)) => match segs.split_first() {
            Some((s, srest)) => match_segment(p, s) && match_segments(rest, srest),
            None => false,
        },
    }
}

/// Un segment, sans `/` : `*` = zéro caractère ou plus, `?` = un caractère.
fn match_segment(p: &str, s: &str) -> bool {
    let p: Vec<char> = p.chars().collect();
    let s: Vec<char> = s.chars().collect();
    let (mut pi, mut si) = (0, 0);
    let (mut star, mut mark) = (None, 0);
    while si < s.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == s[si]) {
            pi += 1;
            si += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = si;
            pi += 1;
        } else if let Some(st) = star {
            pi = st + 1;
            mark += 1;
            si = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

/// Un prompt préparé à l'avance dans un projet, lancé à la main dans une nouvelle conversation.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PendingPrompt {
    pub id: String,
    pub text: String,
    /// Nom donné à la conversation lancée (`claude --name`), par exemple celui d'un ticket.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Ticket du Chantier d'où vient ce prompt (voir chantier.rs).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chantier: Option<crate::chantier::TicketRef>,
}

/// Archivage d'un projet entier (propre à Claude Manager : le dossier n'est pas touché).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectArchive {
    /// Date d'archivage (ms depuis l'époque Unix).
    pub archived_at: u64,
    /// Conversations archivées avec le projet, restaurées avec lui.
    pub session_ids: Vec<String>,
}

/// Une section : regroupement de conversations à l'intérieur d'un projet. Les sections
/// s'imbriquent sans limite de profondeur : la liste reste à plat, `parent_id` désigne la
/// section qui contient celle-ci (absent : au premier niveau).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Section {
    pub id: String,
    pub name: String,
    /// Section parente, ou `None` au premier niveau. Un parent inconnu ou un cycle est lu
    /// comme « premier niveau » par l'interface (voir `groupBySection`). La section par
    /// défaut est toujours au premier niveau.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent_id: Option<String>,
    /// Couleur de fond (`#rrggbb`), ou `None` pour la couleur par défaut.
    pub color: Option<String>,
    /// Identifiants des conversations de la section. Une conversation archivée y reste,
    /// pour retrouver sa section à la restauration.
    pub conversation_ids: Vec<String>,
    pub collapsed: bool,
}

/// Préférences d'une conversation (conservées à l'archivage et à la restauration).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ConversationPrefs {
    /// Couleur de fond (`#rrggbb`), ou `None` pour la couleur par défaut.
    pub color: Option<String>,
    /// Suggestions ignorées, par clé de suggestion (voir suggestions.rs).
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    pub dismissed_suggestions: HashMap<String, Dismissal>,
    /// « Garder éveillé » (menu de l'onglet) : jamais mise en veille, même inactive
    /// (voir src/sleep.ts).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub keep_awake: bool,
}

/// « Ignorer » sur une suggestion : elle reste masquée tant que son palier ne dépasse pas
/// `level` (et, pour une règle qui a un début, tant que la situation n'a pas recommencé
/// après `at`).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Dismissal {
    /// Palier ignoré.
    pub level: u32,
    /// Moment du clic (ms depuis l'époque Unix).
    pub at: u64,
}

/// Seuil par défaut de la règle « Contexte rempli », en pourcentage.
pub const DEFAULT_CONTEXT_THRESHOLD: u32 = 60;
/// Règle « Cache expiré » (alerte avant envoi, voir src/cacheWarning.ts ; aussi l'analyse de fin
/// de conversation, skills.rs) : remplissage minimal du contexte, en pourcentage, par défaut.
pub const DEFAULT_CACHE_ALERT_PERCENT: u32 = 30;
/// Bornes de ce réglage.
pub const CACHE_ALERT_PERCENT_RANGE: (u32, u32) = (5, 95);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct SuggestionSettings {
    /// Règles coupées (identifiants de règle).
    pub disabled: Vec<String>,
    /// Seuil de la règle « Contexte rempli », en pourcentage.
    pub context_threshold: u32,
    /// Règle « Cache expiré » : remplissage du contexte (%) au-delà duquel une conversation au
    /// cache expiré propose un hand off (bandeau à la reprise ou à la frappe, carte avant
    /// l'envoi). Absent d'un fichier plus ancien : valeur par défaut (`serde(default)` du
    /// struct ; l'ancien seuil en jetons, `cacheAlertTokens`, et les réglages de l'ancienne
    /// règle « conversation ancienne », `staleMinutes` / `stalePercent`, sont ignorés).
    pub cache_alert_percent: u32,
}

impl Default for SuggestionSettings {
    fn default() -> Self {
        Self {
            disabled: Vec::new(),
            context_threshold: DEFAULT_CONTEXT_THRESHOLD,
            cache_alert_percent: DEFAULT_CACHE_ALERT_PERCENT,
        }
    }
}

/// Propositions de skills par défaut (voir skills.rs) : fenêtre et intervalle du rappel, en
/// jours, et nombre d'occurrences pour proposer un skill.
pub const DEFAULT_SKILL_WINDOW_DAYS: u32 = 7;
pub const DEFAULT_SKILL_THRESHOLD: u32 = 3;
/// Bornes de ces réglages (fichier modifié à la main).
pub const SKILL_WINDOW_RANGE: (u32, u32) = (1, 60);
pub const SKILL_THRESHOLD_RANGE: (u32, u32) = (2, 20);

/// Réglages du module Skills (`Config::modules.skills`).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct SkillSettings {
    /// Module activé (par défaut) : commande `/kill-and-check-skill`, rappel et fenêtre
    /// « Skills proposés ».
    pub enabled: bool,
    /// Fenêtre de comptage et intervalle minimal entre deux rappels, en jours.
    pub window_days: u32,
    /// Occurrences dans la fenêtre pour proposer un skill.
    pub threshold: u32,
}

impl Default for SkillSettings {
    fn default() -> Self {
        Self { enabled: true, window_days: DEFAULT_SKILL_WINDOW_DAYS, threshold: DEFAULT_SKILL_THRESHOLD }
    }
}

/// Modules de l'app, chacun avec ses réglages (`Config::modules`, voir GLOSSARY.md, « Module »).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Modules {
    /// Module Review (voir review/mod.rs).
    pub review: crate::review::ReviewSettings,
    /// Module Skills : propositions de skills (voir skills.rs).
    pub skills: SkillSettings,
    /// Module Chantier : avancement des tickets de `.scratch` (voir chantier.rs).
    pub chantier: crate::chantier::ChantierSettings,
    /// Module Tâches planifiées (voir scheduled_tasks.rs).
    pub scheduled_tasks: crate::scheduled_tasks::ScheduledTasksSettings,
}

/// Lien d'un hand off, rangé sous l'identifiant de la parente (voir handoff.rs).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct HandoffLink {
    /// Conversation qui a pris le relais.
    pub successor_id: String,
    /// Moment du hand off (ms depuis l'époque Unix).
    pub at: u64,
}

/// Rôle d'une conversation dans un hub (voir GLOSSARY.md, « Hubs »).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum HubRole {
    /// Répartit le travail et reçoit les comptes rendus ; au plus un par hub.
    Coordinateur,
    /// Réalise une tâche confiée par le coordinateur.
    Executant,
    /// Membre d'un hub sans hiérarchie.
    #[default]
    Pair,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct HubMember {
    pub conversation_id: String,
    pub role: HubRole,
}

/// Archivage d'un hub : ses conversations archivées avec lui, restaurées avec lui.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct HubArchive {
    /// Date d'archivage (ms depuis l'époque Unix).
    pub archived_at: u64,
    pub session_ids: Vec<String>,
}

/// Un hub : regroupement de conversations, éventuellement de projets différents, qui
/// travaillent ensemble. Géré uniquement par le backend (voir hubs.rs).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Hub {
    pub id: String,
    pub name: String,
    /// Couleur de fond (`#rrggbb`), ou `None` pour la couleur par défaut.
    pub color: Option<String>,
    /// Membres, dans l'ordre d'ajout. Une conversation est dans un hub au plus.
    pub members: Vec<HubMember>,
    /// Date de création (ms depuis l'époque Unix).
    pub created_at: u64,
    /// Hub archivé : masqué de la barre latérale, ses conversations sont dans les archives.
    pub archived: Option<HubArchive>,
}

/// Une conversation archivée, avec tout ce qu'il faut pour la restaurer.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ArchiveEntry {
    pub session_id: String,
    pub project_key: String,
    pub project_path: Option<String>,
    pub title: String,
    pub message_count: u32,
    pub updated_at: Option<String>,
    /// Date d'archivage (ms depuis l'époque Unix).
    pub archived_at: u64,
    /// Emplacements d'origine, pour la restauration.
    pub original_file: String,
    pub original_dir: Option<String>,
    /// Emplacements dans le dossier d'archive.
    pub archived_file: String,
    pub archived_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub version: u32,
    /// Catégories, dans l'ordre d'affichage.
    pub categories: Vec<Category>,
    /// Préférences par clé de projet.
    pub projects: HashMap<String, ProjectPrefs>,
    /// Préférences par identifiant de conversation.
    pub conversations: HashMap<String, ConversationPrefs>,
    /// Gérée uniquement par le backend (archiver / restaurer).
    pub archives: Vec<ArchiveEntry>,
    pub show_temp_projects: bool,
    /// Onglets des conversations ouvertes regroupés par hub ou par projet (activé par défaut).
    pub group_tabs: bool,
    /// Onglets rouverts au démarrage (activé par défaut, voir `src/openTabs.ts`).
    pub reopen_tabs: bool,
    /// Onglets inactifs mis en veille : `claude` arrêté, relancé au retour sur l'onglet
    /// (activé par défaut, voir `src/sleep.ts`).
    pub sleep_idle_tabs: bool,
    /// Minutes d'inactivité avant la mise en veille d'un onglet.
    pub sleep_idle_minutes: u32,
    /// Conversations archivées depuis plus de `archive_trash_days` jours mises à la Corbeille
    /// automatiquement, avec les projets et hubs archivés vidés (activé par défaut, voir
    /// archive_purge.rs). Plus tard, sans changer de version : champs nouveaux avec valeur par
    /// défaut.
    pub archive_auto_trash: bool,
    pub archive_trash_days: u32,
    /// Notifications système (activées par défaut, voir `src/notifications.ts`) : une
    /// conversation qu'on ne regarde pas passe à l'état *à toi* ou *action requise*.
    pub notifications_enabled: bool,
    /// Notification à la fin d'un tour (état *à toi*).
    pub notify_turn_end: bool,
    /// Notification quand une permission, une question ou une erreur attend (*action requise*).
    pub notify_action_required: bool,
    /// Raisonnement de Claude (blocs `thinking`) affiché, replié, dans la conversation
    /// (activé par défaut).
    pub show_thinking: bool,
    /// Demandes de permission affichées en carte dans la conversation (activé par défaut,
    /// ADR 0008) ; coupé : le terminal intégré remonte, comme avant.
    pub permission_cards: bool,
    /// Taille du texte du terminal intégré, en pixels (bornée par l'interface, voir
    /// `src/terminalFont.ts`).
    pub terminal_font_size: u32,
    pub suggestions: SuggestionSettings,
    /// Hand off : suite de chaque parente, par identifiant de la parente. Gérée uniquement
    /// par le backend (voir handoff.rs) ; conservée tant que l'une des deux conversations existe.
    pub handoff_links: HashMap<String, HandoffLink>,
    /// Consigne du résumé de passation choisie dans les réglages (`None` : texte par défaut,
    /// défini côté interface dans `src/handoff.ts`).
    pub handoff_prompt: Option<String>,
    /// Résumé de passation relu par l'utilisateur avant la création de la suite (désactivé par
    /// défaut : le hand off reste en un clic).
    pub handoff_review: bool,
    /// Hubs, dans l'ordre d'affichage. Gérés uniquement par le backend (voir hubs.rs) ; un
    /// membre est gardé tant que sa conversation existe (sur le disque ou dans les archives).
    pub hubs: Vec<Hub>,
    /// Langue de l'interface (code BCP 47) ; `None` : jamais choisie, l'interface prend celle
    /// du système si elle est intégrée (anglais), sinon le français (voir `resolveLanguage`
    /// dans src/i18n/index.ts). Le français et l'anglais sont livrés avec l'app ; les autres
    /// textes traduits sont dans `languages\<code>.json` (voir languages.rs).
    pub language: Option<String>,
    /// Réglages des propositions de skills d'un fichier en version 6 ou moins : lus seulement,
    /// déplacés dans `modules.skills` par [`migrate`], jamais réécrits.
    #[serde(rename = "skills", skip_serializing)]
    pub legacy_skills: Option<SkillSettings>,
    /// Modules et leurs réglages. Les réglages d'un module désactivé sont conservés.
    pub modules: Modules,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            version: CONFIG_VERSION,
            categories: Vec::new(),
            projects: HashMap::new(),
            conversations: HashMap::new(),
            archives: Vec::new(),
            show_temp_projects: false,
            group_tabs: true,
            reopen_tabs: true,
            sleep_idle_tabs: true,
            sleep_idle_minutes: 30,
            archive_auto_trash: true,
            archive_trash_days: 15,
            notifications_enabled: true,
            notify_turn_end: true,
            notify_action_required: true,
            show_thinking: true,
            permission_cards: true,
            terminal_font_size: 13,
            suggestions: SuggestionSettings::default(),
            handoff_links: HashMap::new(),
            handoff_prompt: None,
            handoff_review: false,
            hubs: Vec::new(),
            language: None,
            legacy_skills: None,
            modules: Modules::default(),
        }
    }
}

/// Emplacements des fichiers de l'appli.
#[derive(Debug, Clone)]
pub struct AppPaths {
    /// `%APPDATA%\claude-manager`
    pub app_dir: PathBuf,
    pub config_file: PathBuf,
    pub cache_file: PathBuf,
    pub archive_dir: PathBuf,
    /// Dossier commun des conversations « Hors projet », créé au premier usage.
    pub no_project_dir: PathBuf,
    /// `~/.claude/projects` (ou `$CLAUDE_CONFIG_DIR/projects`).
    pub claude_projects: PathBuf,
}

/// Dossier de Claude Code : `$CLAUDE_CONFIG_DIR` s'il est défini (et non vide), sinon
/// `~/.claude`.
pub fn claude_dir_from(config_dir: Option<std::ffi::OsString>, home: PathBuf) -> PathBuf {
    config_dir.filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join(".claude"))
}

/// Dossier de Claude Code de cette machine (voir [`claude_dir_from`]).
pub fn claude_dir() -> PathBuf {
    claude_dir_from(std::env::var_os("CLAUDE_CONFIG_DIR"), dirs::home_dir().unwrap_or_default())
}

impl AppPaths {
    pub fn detect() -> Self {
        let app_dir = dirs::config_dir().unwrap_or_else(std::env::temp_dir).join("claude-manager");
        let claude_dir = claude_dir();
        Self {
            config_file: app_dir.join("config.json"),
            cache_file: app_dir.join("cache.json"),
            archive_dir: app_dir.join("archive"),
            no_project_dir: app_dir.join("no-project"),
            claude_projects: claude_dir.join("projects"),
            app_dir,
        }
    }

    /// `path` est-il le dossier des conversations « Hors projet » ?
    pub fn is_no_project(&self, path: &str) -> bool {
        crate::fsutil::same_path(path, &self.no_project_dir.to_string_lossy())
    }

    /// Avant d'utiliser le dossier `path` : crée celui des conversations « Hors projet ». Tout
    /// autre dossier est laissé tel quel ; un échec est signalé ensuite comme un dossier absent.
    pub fn prepare_dir(&self, path: &str) {
        if self.is_no_project(path) {
            let _ = fs::create_dir_all(&self.no_project_dir);
        }
    }
}

/// Ce qui n'a pas marché à la lecture de `config.json`, pour l'interface.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "kind")]
pub enum LoadIssue {
    /// Fichier copié dans `copy`. `recovered` : lu quand même, des caractères ont été remplacés ;
    /// sinon l'app repart d'une configuration vide.
    SetAside { copy: String, recovered: bool },
    /// Fichier ni lu tel quel ni copié : aucun enregistrement ne doit le remplacer.
    Blocked { detail: String },
}

/// Résultat de [`load`].
pub struct Loaded {
    pub config: Config,
    pub issue: Option<LoadIssue>,
}

/// Contenu du fichier (`None` : absent). Une lecture qui échoue (fichier verrouillé un instant par
/// un antivirus ou OneDrive) est retentée.
fn read_with_retries(path: &Path) -> std::io::Result<Option<Vec<u8>>> {
    let mut attempt = 0;
    loop {
        match fs::read(path) {
            Ok(bytes) => return Ok(Some(bytes)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(_) if attempt < 4 => {
                attempt += 1;
                std::thread::sleep(std::time::Duration::from_millis(250));
            }
            Err(e) => return Err(e),
        }
    }
}

/// Configuration lue pour un hook : vide si le fichier est absent, invalide ou illisible. Ne fait
/// jamais de copie : un hook passe à chaque tour.
pub fn peek(path: &Path) -> Config {
    let bytes = read_with_retries(path).ok().flatten().unwrap_or_default();
    serde_json::from_str(&String::from_utf8_lossy(&bytes)).map(migrate).unwrap_or_default()
}

/// Charge la configuration, pour l'app (les hooks : [`peek`]). Seul un fichier absent donne
/// d'emblée une configuration vide. Tout fichier qui n'est pas lu tel quel est d'abord copié à part
/// (`config.json.bad-<date>`), pour qu'aucun enregistrement ne l'écrase sans trace :
/// un fichier qui n'est pas en UTF-8 (réenregistré en ANSI) est lu en remplaçant les
/// caractères invalides ; un JSON invalide ou un fichier toujours illisible donne une
/// configuration vide. Un fichier illisible dont la copie se lit est chargé depuis elle. Copie
/// impossible : [`LoadIssue::Blocked`].
pub fn load(path: &Path) -> Loaded {
    load_with(path, backup_unreadable)
}

/// Configuration contenue dans `bytes` (`None` : JSON invalide), et ce qui n'allait pas.
fn parse(bytes: &[u8]) -> (Option<Config>, Option<String>) {
    let not_utf8 = std::str::from_utf8(bytes).err().map(|e| e.to_string());
    match serde_json::from_str::<Config>(&String::from_utf8_lossy(bytes)) {
        Ok(cfg) => (Some(migrate(cfg)), not_utf8),
        Err(e) => (None, Some(e.to_string())),
    }
}

fn load_with(path: &Path, backup: impl FnOnce(&Path) -> std::io::Result<PathBuf>) -> Loaded {
    let (read, unread) = match read_with_retries(path) {
        Ok(None) => return Loaded { config: Config::default(), issue: None },
        Ok(Some(bytes)) => (parse(&bytes), false),
        Err(e) => ((None, Some(e.to_string())), true),
    };
    let (mut config, problem) = read;
    let Some(problem) = problem else {
        return Loaded { config: config.unwrap_or_default(), issue: None };
    };
    let issue = match backup(path) {
        Ok(copy) => {
            // Verrou relâché entre la dernière lecture et la copie : le contenu est dans la copie.
            let reread = if unread { fs::read(&copy).ok().map(|bytes| parse(&bytes)) } else { None };
            if let Some((Some(cfg), None)) = reread {
                let _ = fs::remove_file(&copy);
                return Loaded { config: cfg, issue: None };
            }
            config = config.or(reread.and_then(|(cfg, _)| cfg));
            LoadIssue::SetAside { copy: copy.to_string_lossy().into_owned(), recovered: config.is_some() }
        }
        Err(e) => {
            let copy_error = e.to_string();
            LoadIssue::Blocked { detail: if copy_error == problem { problem } else { format!("{problem} ; {copy_error}") } }
        }
    };
    Loaded { config: config.unwrap_or_default(), issue: Some(issue) }
}

/// `config.json` vu par l'app : tous ses enregistrements passent par [`ConfigFile::save`], refusé
/// tant que le fichier n'a pu être ni lu ni copié ([`LoadIssue::Blocked`]).
pub struct ConfigFile {
    path: PathBuf,
    issue: Mutex<Option<LoadIssue>>,
}

impl ConfigFile {
    pub fn open(path: PathBuf) -> (Self, Config) {
        let Loaded { config, issue } = load(&path);
        (Self { path, issue: Mutex::new(issue) }, config)
    }

    pub fn issue(&self) -> Option<LoadIssue> {
        self.issue.lock().unwrap().clone()
    }

    /// Erreur si les enregistrements sont refusés. À vérifier avant de déplacer des fichiers que
    /// la configuration doit ensuite retenir (archives).
    pub fn check_writable(&self) -> Result<(), String> {
        match &*self.issue.lock().unwrap() {
            Some(LoadIssue::Blocked { detail }) => Err(ui_err("config.saveBlocked", json!({ "detail": detail }))),
            _ => Ok(()),
        }
    }

    pub fn save(&self, cfg: &Config) -> Result<(), String> {
        self.check_writable()?;
        save(&self.path, cfg).map_err(|e| ui_err("config.saveFailed", json!({ "detail": e.to_string() })))
    }

    /// Relit le fichier si les enregistrements sont refusés, et remplace alors `current`. Sans
    /// effet s'ils sont permis. Erreur si le fichier n'est toujours ni lisible ni copiable.
    pub fn retry(&self, current: &Mutex<Config>) -> Result<(), String> {
        if self.check_writable().is_ok() {
            return Ok(());
        }
        // Lecture lente (nouveaux essais) : hors des verrous.
        let loaded = load(&self.path);
        let mut current = current.lock().unwrap();
        if self.check_writable().is_ok() {
            return Ok(()); // débloqué entre-temps par un autre appel
        }
        *self.issue.lock().unwrap() = loaded.issue;
        self.check_writable()?;
        *current = loaded.config;
        Ok(())
    }
}

/// JSON d'un fichier de l'app (null : absent). Un fichier qui n'est pas du JSON est d'abord copié à
/// part (`x.json.bad-<date>`), pour que le prochain enregistrement ne l'écrase pas sans trace, et
/// donne null. Erreur si le fichier existe mais ne peut pas être lu (verrouillé un instant), ou s'il
/// est invalide et ne peut pas être copié.
pub(crate) fn read_json_or_set_aside(path: &Path) -> std::io::Result<serde_json::Value> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(serde_json::Value::Null),
        Err(e) => return Err(e),
    };
    match serde_json::from_slice(&bytes) {
        Ok(value) => Ok(value),
        Err(_) => backup_unreadable(path).map(|_| serde_json::Value::Null),
    }
}

/// Copie un fichier `x.json` en `x.json.bad-<secondes>` à côté de l'original. Renvoie la copie.
fn backup_unreadable(path: &Path) -> std::io::Result<PathBuf> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let copy = path.with_extension(format!("json.bad-{stamp}"));
    fs::copy(path, &copy)?;
    Ok(copy)
}

/// Met une configuration lue sur disque au format courant.
/// 1 → … → 6 : rien à convertir, les nouveaux champs prennent leur valeur par défaut.
/// 6 → 7 : les réglages des skills (`skills`) passent dans `modules.skills`, activation comprise.
pub fn migrate(mut cfg: Config) -> Config {
    let legacy = cfg.legacy_skills.take();
    if cfg.version < 7
        && let Some(s) = legacy
    {
        cfg.modules.skills = s;
    }
    if cfg.version < CONFIG_VERSION {
        cfg.version = CONFIG_VERSION;
    }
    // Anciennes entrées qui rangeaient un worktree comme un projet : nettoyées en silence.
    crate::worktrees::clean_config(&mut cfg);
    cfg
}

/// Retire les conversations qui n'existent plus des sections et des préférences par
/// conversation. `existing` : identifiants des conversations présentes sur le disque ;
/// les conversations archivées sont conservées (elles retrouvent ainsi leur section et
/// leur couleur à la restauration). Une conversation présente dans plusieurs sections
/// n'est gardée que dans la première. Un lien de hand off est gardé tant que la parente ou
/// la suite existe. Une conversation qui n'existe plus quitte son hub et le lien de son ticket
/// (module Chantier). Renvoie `true` si quelque chose a changé.
pub fn prune_conversations(cfg: &mut Config, existing: &HashSet<String>) -> bool {
    let archived: HashSet<String> = cfg.archives.iter().map(|a| a.session_id.clone()).collect();
    let keep = |id: &str| existing.contains(id) || archived.contains(id);
    let mut changed = false;
    let mut seen = HashSet::new();
    // Ordre stable des projets, pour que le choix entre doublons soit reproductible.
    let mut keys: Vec<String> = cfg.projects.keys().cloned().collect();
    keys.sort();
    for key in keys {
        let prefs = cfg.projects.get_mut(&key).expect("clé lue juste avant");
        for section in &mut prefs.sections {
            let before = section.conversation_ids.len();
            section.conversation_ids.retain(|id| keep(id) && seen.insert(id.clone()));
            changed |= section.conversation_ids.len() != before;
        }
    }
    let before = cfg.conversations.len();
    cfg.conversations.retain(|id, p| keep(id) && *p != ConversationPrefs::default());
    changed |= cfg.conversations.len() != before;
    let before = cfg.handoff_links.len();
    cfg.handoff_links.retain(|parent, link| keep(parent) || keep(&link.successor_id));
    changed |= cfg.handoff_links.len() != before;
    changed |= crate::chantier::prune_links(cfg, keep);
    crate::hubs::prune(cfg, keep) || changed
}

/// Vide les futurs prompts des projets qui ont disparu : `present` contient les clés des
/// projets encore listés (dossier de Claude Code ou projet créé dans l'appli). Un projet
/// archivé garde les siens. Renvoie `true` si quelque chose a changé.
pub fn prune_pending_prompts(cfg: &mut Config, present: &HashSet<String>) -> bool {
    let mut changed = false;
    for (key, prefs) in cfg.projects.iter_mut() {
        if prefs.archived.is_none() && !prefs.pending_prompts.is_empty() && !present.contains(key) {
            prefs.pending_prompts.clear();
            changed = true;
        }
    }
    changed
}

/// Un projet archivé où une nouvelle conversation est apparue (Claude Desktop, terminal externe)
/// revient dans la barre latérale ; ses conversations archivées restent dans les archives.
/// `sessions` : identifiants des conversations listées par projet. Une conversation archivée
/// (avec le projet ou seule) ne compte pas : un scan lu avant l'archivage la montre encore.
/// Renvoie `true` si quelque chose a changé.
pub fn wake_archived_projects<'a>(cfg: &mut Config, sessions: impl IntoIterator<Item = (&'a str, Vec<&'a str>)>) -> bool {
    let archived: HashSet<String> = cfg.archives.iter().map(|a| a.session_id.clone()).collect();
    let mut changed = false;
    for (key, ids) in sessions {
        let Some(prefs) = cfg.projects.get_mut(key) else { continue };
        let Some(archive) = &prefs.archived else { continue };
        if ids.iter().any(|id| !archived.contains(*id) && !archive.session_ids.iter().any(|x| x == id)) {
            prefs.archived = None;
            changed = true;
        }
    }
    changed
}

/// Clé du projet archivé auquel appartient une conversation archivée avec lui.
pub fn archived_project_of(cfg: &Config, session_id: &str) -> Option<String> {
    cfg.projects
        .iter()
        .find(|(_, p)| p.archived.as_ref().is_some_and(|a| a.session_ids.iter().any(|id| id == session_id)))
        .map(|(k, _)| k.clone())
}

/// Une conversation archivée avec son projet n'est plus dans les archives (restaurée seule
/// ou mise à la Corbeille) : elle est retirée de la liste du projet. Restaurée seule
/// (`restored`), elle fait aussi revenir le projet. Renvoie `true` si quelque chose a changé.
pub fn detach_from_archived_project(cfg: &mut Config, session_id: &str, restored: bool) -> bool {
    let Some(key) = archived_project_of(cfg, session_id) else { return false };
    let prefs = cfg.projects.get_mut(&key).expect("clé trouvée juste avant");
    if restored {
        prefs.archived = None;
    } else if let Some(a) = prefs.archived.as_mut() {
        a.session_ids.retain(|id| id != session_id);
    }
    true
}

/// Accorde la config à un scan, sous un seul verrou : conversations disparues retirées
/// ([`prune_conversations`]), projets archivés réveillés ([`wake_archived_projects`]), futurs
/// prompts des projets disparus vidés ([`prune_pending_prompts`]). `listed` : conversations de
/// chaque projet trouvé sur le disque ; `open` : conversations ouvertes dans le terminal intégré,
/// gardées même sans fichier. Dossier des projets introuvable (`root_found` faux) : un scan
/// vide n'efface rien. Renvoie `true` si quelque chose a changé.
pub fn reconcile(cfg: &mut Config, listed: &[(&str, Vec<&str>)], open: &[String], root_found: bool) -> bool {
    let mut changed = false;
    if root_found {
        let existing: HashSet<String> = listed.iter().flat_map(|(_, ids)| ids.iter().map(|id| id.to_string())).chain(open.iter().cloned()).collect();
        changed |= prune_conversations(cfg, &existing);
    }
    changed |= wake_archived_projects(cfg, listed.iter().map(|(k, ids)| (*k, ids.clone())));
    if root_found {
        let mut present: HashSet<String> = listed.iter().map(|(k, _)| k.to_string()).collect();
        present.extend(known_projects(cfg));
        changed |= prune_pending_prompts(cfg, &present);
    }
    changed
}

/// Projets connus de la config même sans conversation : rangés dans une catégorie, ou créés
/// depuis l'appli (chemin renseigné).
pub fn known_projects(cfg: &Config) -> Vec<String> {
    let mut known: Vec<String> = cfg.categories.iter().flat_map(|c| c.project_keys.clone()).collect();
    known.extend(cfg.projects.iter().filter(|(_, p)| p.path.is_some()).map(|(k, _)| k.clone()));
    known
}

/// Applique à `current` (config du backend) la modification faite par l'interface : `mine` est
/// `base` (dernière config reçue par l'interface) modifiée. Seuls les champs que l'interface a
/// changés sont repris ; les autres gardent leur valeur courante, même si l'interface en avait
/// une copie périmée. Les objets JSON sont fusionnés clé par clé, le reste (listes, valeurs)
/// est remplacé en bloc.
pub fn merge_edit(base: &serde_json::Value, mine: serde_json::Value, current: serde_json::Value) -> serde_json::Value {
    use serde_json::Value;
    if *base == mine {
        return current;
    }
    let (Value::Object(b), Value::Object(m), Value::Object(mut c)) = (base, &mine, current) else {
        return mine;
    };
    for k in b.keys().filter(|k| !m.contains_key(*k)) {
        c.remove(k);
    }
    for (k, mv) in m {
        if b.get(k) == Some(mv) {
            continue;
        }
        let merged = match (b.get(k), c.remove(k)) {
            (Some(bv), Some(cv)) => merge_edit(bv, mv.clone(), cv),
            _ => mv.clone(),
        };
        c.insert(k.clone(), merged);
    }
    Value::Object(c)
}

/// Écrit la configuration sans vérification : l'app passe par [`ConfigFile::save`].
pub fn save(path: &Path, cfg: &Config) -> std::io::Result<()> {
    let text = serde_json::to_string_pretty(cfg).map_err(std::io::Error::other)?;
    crate::fsutil::write_atomic(path, text.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pending_prompts_default_roundtrip_and_prune() {
        // Ancien fichier sans le champ : liste vide.
        let cfg: Config = serde_json::from_str(r#"{"projects":{"a":{"displayName":"A"}}}"#).unwrap();
        assert!(cfg.projects["a"].pending_prompts.is_empty());

        let mut cfg = Config::default();
        let prompt = |id: &str| PendingPrompt { id: id.into(), text: format!("texte {id}"), ..Default::default() };
        for key in ["vivant", "disparu", "archive"] {
            cfg.projects.insert(key.into(), ProjectPrefs { pending_prompts: vec![prompt("1"), prompt("2")], ..Default::default() });
        }
        cfg.projects.get_mut("archive").unwrap().archived = Some(ProjectArchive::default());
        let json = serde_json::to_string(&cfg).unwrap();
        let back: Config = serde_json::from_str(&json).unwrap();
        assert_eq!(back.projects["vivant"].pending_prompts, vec![prompt("1"), prompt("2")]);

        let present: HashSet<String> = ["vivant".to_string()].into();
        assert!(prune_pending_prompts(&mut cfg, &present));
        assert_eq!(cfg.projects["vivant"].pending_prompts.len(), 2);
        assert!(cfg.projects["disparu"].pending_prompts.is_empty());
        assert_eq!(cfg.projects["archive"].pending_prompts.len(), 2);
        assert!(!prune_pending_prompts(&mut cfg, &present));
    }

    #[test]
    fn roundtrip_and_corrupt_file() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        assert!(load(&p).config.categories.is_empty());

        let mut cfg = Config::default();
        cfg.categories.push(Category { id: "c1".into(), name: "Perso".into(), ..Default::default() });
        save(&p, &cfg).unwrap();
        assert_eq!(load(&p).config.categories[0].name, "Perso");

        // Champs inconnus / manquants tolérés.
        fs::write(&p, r#"{"categories":[{"name":"X","futur":1}]}"#).unwrap();
        assert_eq!(load(&p).config.categories[0].name, "X");

        // Fichier corrompu : configuration vide, original conservé à part.
        fs::write(&p, "{oups").unwrap();
        assert!(load(&p).config.categories.is_empty());
        assert!(fs::read_dir(dir.path()).unwrap().any(|e| e.unwrap().file_name().to_string_lossy().contains("bad-")));
    }

    #[test]
    fn non_utf8_file_is_read_and_backed_up() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        // « Thé » en Windows-1252 : 0xE9 n'est pas de l'UTF-8 valide.
        let mut ansi = br#"{"categories":[{"id":"c1","name":"Th"#.to_vec();
        ansi.push(0xE9);
        ansi.extend_from_slice(br#""}]}"#);
        fs::write(&p, &ansi).unwrap();
        let cfg = load(&p).config;
        assert_eq!(cfg.categories.len(), 1);
        assert_eq!(cfg.categories[0].id, "c1");
        let backups: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().path())
            .filter(|p| p.to_string_lossy().contains("bad-"))
            .collect();
        assert_eq!(backups.len(), 1);
        assert_eq!(fs::read(&backups[0]).unwrap(), ansi);
    }

    #[test]
    fn save_is_refused_while_the_file_is_neither_read_nor_copied() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        fs::write(&p, "{oups").unwrap();
        let Loaded { config, issue } = load_with(&p, |_| Err(std::io::Error::other("copie refusée")));
        assert!(matches!(&issue, Some(LoadIssue::Blocked { detail }) if detail.contains("copie refusée")));
        let file = ConfigFile { path: p.clone(), issue: Mutex::new(issue) };
        assert!(file.save(&config).unwrap_err().contains("config.saveBlocked"));
        assert_eq!(fs::read_to_string(&p).unwrap(), "{oups");

        // Fichier redevenu lisible : son contenu est repris, les enregistrements sont permis.
        fs::write(&p, r#"{"categories":[{"name":"X"}]}"#).unwrap();
        let current = Mutex::new(config);
        file.retry(&current).unwrap();
        assert_eq!(file.issue(), None);
        assert_eq!(current.lock().unwrap().categories[0].name, "X");
        file.save(&current.lock().unwrap()).unwrap();
        // Rien à relire : la configuration en mémoire est gardée.
        current.lock().unwrap().categories.clear();
        file.retry(&current).unwrap();
        assert!(current.lock().unwrap().categories.is_empty());
    }

    #[test]
    fn save_is_allowed_once_the_file_is_copied() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        fs::write(&p, "{oups").unwrap();
        let (file, config) = ConfigFile::open(p.clone());
        let Some(LoadIssue::SetAside { copy, recovered: false }) = file.issue() else { panic!("{:?}", file.issue()) };
        file.save(&config).unwrap();
        assert_eq!(fs::read_to_string(copy).unwrap(), "{oups");
        assert_eq!(load(&p).issue, None);
    }

    /// Verrou exclusif d'un autre programme : ni lecture ni copie.
    #[cfg(windows)]
    #[test]
    fn locked_file_blocks_saves_until_retry() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        let text = r#"{"categories":[{"name":"X"}]}"#;
        fs::write(&p, text).unwrap();
        let lock = fs::OpenOptions::new().read(true).share_mode(0).open(&p).unwrap();
        let (file, config) = ConfigFile::open(p.clone());
        let current = Mutex::new(config);
        assert!(file.save(&current.lock().unwrap()).is_err());
        assert!(file.retry(&current).is_err());
        drop(lock);
        assert_eq!(fs::read_to_string(&p).unwrap(), text);
        file.retry(&current).unwrap();
        assert_eq!(current.lock().unwrap().categories[0].name, "X");
    }

    /// Verrou relâché juste après la dernière lecture : la copie réussit, son contenu est repris.
    #[cfg(windows)]
    #[test]
    fn file_unlocked_before_the_copy_is_loaded_from_it() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        let load_unlocking = |text: &str| {
            fs::write(&p, text).unwrap();
            let lock = fs::OpenOptions::new().read(true).share_mode(0).open(&p).unwrap();
            load_with(&p, |path| {
                drop(lock);
                backup_unreadable(path)
            })
        };
        let loaded = load_unlocking(r#"{"categories":[{"name":"X"}]}"#);
        assert_eq!(loaded.issue, None);
        assert_eq!(loaded.config.categories[0].name, "X");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);

        let Some(LoadIssue::SetAside { copy, recovered: false }) = load_unlocking("{oups").issue else { panic!() };
        assert_eq!(fs::read_to_string(copy).unwrap(), "{oups");
    }

    #[test]
    fn peek_never_copies() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        assert!(peek(&p).categories.is_empty());
        fs::write(&p, "{oups").unwrap();
        assert!(peek(&p).categories.is_empty());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
        fs::write(&p, r#"{"categories":[{"name":"X"}]}"#).unwrap();
        assert_eq!(peek(&p).categories[0].name, "X");
    }

    #[test]
    fn migrates_v1_without_loss() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        let v1 = r##"{
          "version": 1,
          "categories": [{"id":"c1","name":"Perso","color":"#7c3aed","projectKeys":["C--p"]}],
          "projects": {"C--p": {"displayName":"Mon projet","color":"#fde68a","path":"C:\\p"}},
          "archives": [{"sessionId":"s1","projectKey":"C--p","title":"T","archivedAt":5,"originalFile":"o","archivedFile":"a"}],
          "showTempProjects": true
        }"##;
        fs::write(&p, v1).unwrap();
        let cfg = load(&p).config;
        assert_eq!(cfg.version, CONFIG_VERSION);
        assert_eq!(cfg.categories[0].project_keys, vec!["C--p"]);
        assert_eq!(cfg.categories[0].color.as_deref(), Some("#7c3aed"));
        let prefs = &cfg.projects["C--p"];
        assert_eq!(prefs.display_name.as_deref(), Some("Mon projet"));
        assert_eq!(prefs.color.as_deref(), Some("#fde68a"));
        assert_eq!(prefs.path.as_deref(), Some("C:\\p"));
        assert!(prefs.sections.is_empty());
        assert!(cfg.conversations.is_empty());
        assert_eq!(cfg.archives[0].session_id, "s1");
        assert_eq!(cfg.archives[0].archived_at, 5);
        assert!(cfg.show_temp_projects);
        // Réglage absent d'un vieux fichier : onglets regroupés.
        assert!(cfg.group_tabs);
        assert!(cfg.reopen_tabs);
        // Mise en veille absente d'un vieux fichier : activée, 30 minutes.
        assert!(cfg.sleep_idle_tabs);
        assert_eq!(cfg.sleep_idle_minutes, 30);

        // Enregistrée puis relue au nouveau format : identique.
        save(&p, &cfg).unwrap();
        let again = load(&p).config;
        assert_eq!(serde_json::to_value(&again).unwrap(), serde_json::to_value(&cfg).unwrap());
        assert!(fs::read_to_string(&p).unwrap().contains(&format!("\"version\": {CONFIG_VERSION}")));
        // Réglages des suggestions absents : valeurs par défaut.
        assert_eq!(cfg.suggestions, SuggestionSettings::default());
        assert_eq!(cfg.suggestions.context_threshold, 60);
    }

    #[test]
    fn skills_move_into_modules() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        // Version 6 : réglages à la racine, analyse coupée.
        fs::write(&p, r#"{"version":6,"skills":{"enabled":false,"windowDays":14,"threshold":5}}"#).unwrap();
        let cfg = load(&p).config;
        assert_eq!(cfg.modules.skills, SkillSettings { enabled: false, window_days: 14, threshold: 5 });
        assert!(cfg.legacy_skills.is_none());
        save(&p, &cfg).unwrap();
        let json: serde_json::Value = serde_json::from_str(&fs::read_to_string(&p).unwrap()).unwrap();
        assert!(json.get("skills").is_none());
        assert_eq!(json["modules"]["skills"]["windowDays"], 14);
        assert_eq!(load(&p).config.modules.skills, cfg.modules.skills);

        // Sans réglage : module activé par défaut.
        fs::write(&p, r#"{"version":6}"#).unwrap();
        assert!(load(&p).config.modules.skills.enabled);
        // Version 7 : un `skills` à la racine est ignoré.
        fs::write(&p, r#"{"version":7,"skills":{"enabled":false}}"#).unwrap();
        assert!(load(&p).config.modules.skills.enabled);
    }

    #[test]
    fn notifications_default_when_missing() {
        // Fichier d'avant les notifications système : tout activé.
        let cfg: Config = serde_json::from_str(r#"{"version":7,"sleepIdleTabs":false}"#).unwrap();
        assert!(cfg.notifications_enabled && cfg.notify_turn_end && cfg.notify_action_required);
        let cfg: Config = serde_json::from_str(r#"{"notificationsEnabled":false,"notifyTurnEnd":false}"#).unwrap();
        assert!(!cfg.notifications_enabled && !cfg.notify_turn_end && cfg.notify_action_required);
        let back = serde_json::to_value(&cfg).unwrap();
        assert_eq!(back["notificationsEnabled"], false);
        assert_eq!(back["notifyActionRequired"], true);
    }

    #[test]
    fn show_thinking_default_when_missing() {
        // Fichier d'avant le raisonnement repliable : affiché.
        let cfg: Config = serde_json::from_str(r#"{"version":7}"#).unwrap();
        assert!(cfg.show_thinking);
        let cfg: Config = serde_json::from_str(r#"{"showThinking":false}"#).unwrap();
        assert!(!cfg.show_thinking);
        assert_eq!(serde_json::to_value(&cfg).unwrap()["showThinking"], false);
    }

    #[test]
    fn permission_cards_default_when_missing() {
        // Fichier d'avant les cartes de permission : activées.
        let cfg: Config = serde_json::from_str(r#"{"version":7}"#).unwrap();
        assert!(cfg.permission_cards);
        let cfg: Config = serde_json::from_str(r#"{"permissionCards":false}"#).unwrap();
        assert!(!cfg.permission_cards);
        assert_eq!(serde_json::to_value(&cfg).unwrap()["permissionCards"], false);
    }

    #[test]
    fn terminal_font_size_default_when_missing() {
        let cfg: Config = serde_json::from_str(r#"{"version":7}"#).unwrap();
        assert_eq!(cfg.terminal_font_size, 13);
        let cfg: Config = serde_json::from_str(r#"{"terminalFontSize":16}"#).unwrap();
        assert_eq!(serde_json::to_value(&cfg).unwrap()["terminalFontSize"], 16);
    }

    #[test]
    fn suggestion_settings_default_when_missing() {
        let s: SuggestionSettings = serde_json::from_str(r#"{"disabled":["hub"],"contextThreshold":70,"staleMinutes":90}"#).unwrap();
        assert_eq!(s.context_threshold, 70);
        let back = serde_json::to_value(&s).unwrap();
        assert!(back.get("staleMinutes").is_none());
        assert_eq!(s.cache_alert_percent, DEFAULT_CACHE_ALERT_PERCENT);
        assert_eq!(back["cacheAlertPercent"], 30);
        let s: SuggestionSettings = serde_json::from_str(r#"{"cacheAlertPercent":50}"#).unwrap();
        assert_eq!((s.cache_alert_percent, s.context_threshold), (50, DEFAULT_CONTEXT_THRESHOLD));
        // Ancien seuil en jetons : ignoré, valeur par défaut en pourcentage.
        let s: SuggestionSettings = serde_json::from_str(r#"{"cacheAlertTokens":120000}"#).unwrap();
        assert_eq!(s.cache_alert_percent, DEFAULT_CACHE_ALERT_PERCENT);
    }

    #[test]
    fn sections_and_conversation_prefs_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        let mut cfg = Config::default();
        cfg.projects.entry("C--p".into()).or_default().sections.push(Section {
            id: "sec".into(),
            name: "Backend".into(),
            color: Some("#2563eb".into()),
            conversation_ids: vec!["a".into(), "b".into()],
            collapsed: true,
            ..Default::default()
        });
        // Sous-section : le parent est écrit ; une section de premier niveau n'écrit rien.
        cfg.projects.get_mut("C--p").unwrap().sections.push(Section {
            id: "sub".into(),
            name: "API".into(),
            parent_id: Some("sec".into()),
            ..Default::default()
        });
        cfg.conversations.insert("a".into(), ConversationPrefs { color: Some("#dc2626".into()), ..Default::default() });
        save(&p, &cfg).unwrap();
        let text = fs::read_to_string(&p).unwrap();
        assert!(text.contains("\"conversationIds\"") && text.contains("\"conversations\""));
        assert_eq!(text.matches("\"parentId\"").count(), 1);
        let back = load(&p).config;
        let s = &back.projects["C--p"].sections[0];
        assert_eq!((s.name.as_str(), s.collapsed, s.conversation_ids.len()), ("Backend", true, 2));
        assert_eq!(s.parent_id, None);
        assert_eq!(back.projects["C--p"].sections[1].parent_id.as_deref(), Some("sec"));
        assert_eq!(back.conversations["a"].color.as_deref(), Some("#dc2626"));
    }

    #[test]
    fn merge_edit_keeps_backend_changes_the_interface_did_not_make() {
        use serde_json::json;
        // L'interface a une copie d'avant le scan : la conversation « b » existait, le projet était archivé.
        let base = json!({ "language": "fr", "conversations": { "a": { "color": "#000" }, "b": { "color": "#111" } }, "projects": { "p": { "archived": { "archivedAt": 1 }, "color": null } } });
        let mine = json!({ "language": "en", "conversations": { "a": { "color": "#222" }, "b": { "color": "#111" } }, "projects": { "p": { "archived": { "archivedAt": 1 }, "color": "#333" } } });
        // Entre-temps, le backend a retiré « b », réveillé « p » et ajouté une préférence à « c ».
        let current = json!({ "language": "fr", "conversations": { "a": { "color": "#000" }, "c": { "color": "#444" } }, "projects": { "p": { "color": null } } });
        let merged = merge_edit(&base, mine, current);
        assert_eq!(
            merged,
            json!({ "language": "en", "conversations": { "a": { "color": "#222" }, "c": { "color": "#444" } }, "projects": { "p": { "color": "#333" } } })
        );
        // Une clé retirée par l'interface est retirée ; une liste est remplacée en bloc.
        let base = json!({ "conversations": { "a": {} }, "categories": [1, 2] });
        let mine = json!({ "conversations": {}, "categories": [2, 1] });
        let current = json!({ "conversations": { "a": {}, "c": {} }, "categories": [1, 2, 3] });
        assert_eq!(merge_edit(&base, mine, current), json!({ "conversations": { "c": {} }, "categories": [2, 1] }));
    }

    #[test]
    fn reconcile_prunes_wakes_and_keeps_everything_without_projects_folder() {
        let mut cfg = Config::default();
        cfg.conversations.insert("disparue".into(), ConversationPrefs { color: Some("#000000".into()), ..Default::default() });
        cfg.conversations.insert("ouverte".into(), ConversationPrefs { color: Some("#000000".into()), ..Default::default() });
        cfg.projects.entry("archive".into()).or_default().archived = Some(ProjectArchive { archived_at: 1, session_ids: vec![] });
        cfg.projects.entry("parti".into()).or_default().pending_prompts.push(PendingPrompt::default());
        cfg.projects.entry("cree".into()).or_default().path = Some("C:\\cree".into());
        cfg.projects.get_mut("cree").unwrap().pending_prompts.push(PendingPrompt::default());
        let listed = [("archive", vec!["neuve"])];
        let open = vec!["ouverte".to_string()];

        let mut untouched = cfg.clone();
        assert!(!reconcile(&mut untouched, &[], &open, false));
        assert!(untouched.conversations.contains_key("disparue"));

        assert!(reconcile(&mut cfg, &listed, &open, true));
        assert!(!cfg.conversations.contains_key("disparue") && cfg.conversations.contains_key("ouverte"));
        assert!(cfg.projects["archive"].archived.is_none());
        assert!(cfg.projects["parti"].pending_prompts.is_empty());
        assert_eq!(cfg.projects["cree"].pending_prompts.len(), 1);
        assert!(!reconcile(&mut cfg, &listed, &open, true));
    }

    #[test]
    fn wake_archived_projects_only_for_new_conversations() {
        let mut cfg = Config::default();
        cfg.projects.entry("p".into()).or_default().archived = Some(ProjectArchive { archived_at: 1, session_ids: vec!["a".into()] });
        cfg.archives.push(serde_json::from_value(serde_json::json!({"sessionId":"b","projectKey":"p","title":"T","archivedAt":1,"originalFile":"o","archivedFile":"x"})).unwrap());
        // Scan lu avant l'archivage : seulement des conversations archivées.
        assert!(!wake_archived_projects(&mut cfg, [("p", vec!["a", "b"])]));
        assert!(cfg.projects["p"].archived.is_some());
        assert!(!wake_archived_projects(&mut cfg, [("autre", vec!["c"])]));
        assert!(wake_archived_projects(&mut cfg, [("p", vec!["a", "c"])]));
        assert!(cfg.projects["p"].archived.is_none());
    }

    #[test]
    fn prune_removes_missing_conversations_but_keeps_archived() {
        let mut cfg = Config::default();
        let prefs = cfg.projects.entry("C--p".into()).or_default();
        prefs.sections.push(Section {
            id: "s1".into(),
            conversation_ids: vec!["vivante".into(), "disparue".into(), "archivee".into()],
            ..Default::default()
        });
        // Doublon dans une deuxième section : gardé seulement dans la première.
        prefs.sections.push(Section { id: "s2".into(), conversation_ids: vec!["vivante".into()], ..Default::default() });
        cfg.archives.push(ArchiveEntry { session_id: "archivee".into(), ..Default::default() });
        cfg.conversations.insert("vivante".into(), ConversationPrefs { color: Some("#000000".into()), ..Default::default() });
        cfg.conversations.insert("archivee".into(), ConversationPrefs { color: Some("#ffffff".into()), ..Default::default() });
        cfg.conversations.insert("disparue".into(), ConversationPrefs { color: Some("#123456".into()), ..Default::default() });
        cfg.conversations.insert("sans-pref".into(), ConversationPrefs::default());

        let existing: HashSet<String> = ["vivante".to_string(), "sans-pref".to_string()].into();
        assert!(prune_conversations(&mut cfg, &existing));
        let sections = &cfg.projects["C--p"].sections;
        assert_eq!(sections[0].conversation_ids, vec!["vivante", "archivee"]);
        assert!(sections[1].conversation_ids.is_empty());
        let mut ids: Vec<_> = cfg.conversations.keys().cloned().collect();
        ids.sort();
        assert_eq!(ids, vec!["archivee", "vivante"]);

        // Rien à retirer la deuxième fois.
        assert!(!prune_conversations(&mut cfg, &existing));
    }

    #[test]
    fn suggestion_settings_and_dismissals_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        let mut cfg = Config {
            suggestions: SuggestionSettings { disabled: vec!["context".into()], context_threshold: 70, ..Default::default() },
            ..Default::default()
        };
        cfg.conversations.entry("a".into()).or_default().dismissed_suggestions.insert("context".into(), Dismissal { level: 80, at: 5 });
        cfg.conversations.insert("b".into(), ConversationPrefs { color: Some("#000000".into()), ..Default::default() });
        save(&p, &cfg).unwrap();
        let text = fs::read_to_string(&p).unwrap();
        assert!(text.contains("\"contextThreshold\": 70") && text.contains("\"dismissedSuggestions\""));
        // Aucune suggestion ignorée : le champ n'est pas écrit.
        assert_eq!(text.matches("dismissedSuggestions").count(), 1);
        let back = load(&p).config;
        assert_eq!(back.suggestions, cfg.suggestions);
        assert_eq!(back.conversations["a"].dismissed_suggestions["context"], Dismissal { level: 80, at: 5 });
        // Une conversation qui n'a qu'une suggestion ignorée garde ses préférences.
        let mut back = back;
        let existing: HashSet<String> = ["a".to_string(), "b".to_string()].into();
        assert!(!prune_conversations(&mut back, &existing));
        assert!(back.conversations.contains_key("a"));
    }

    #[test]
    fn handoff_links_and_prompt_roundtrip() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        // Fichier en version 3 : pas de lien, consigne par défaut.
        fs::write(&p, r#"{"version":3,"categories":[]}"#).unwrap();
        let cfg = load(&p).config;
        assert_eq!(cfg.version, CONFIG_VERSION);
        assert!(cfg.handoff_links.is_empty() && cfg.handoff_prompt.is_none() && !cfg.handoff_review);

        let mut cfg = Config { handoff_prompt: Some("Résume.".into()), handoff_review: true, ..Default::default() };
        cfg.handoff_links.insert("parente".into(), HandoffLink { successor_id: "suite".into(), at: 9 });
        save(&p, &cfg).unwrap();
        let text = fs::read_to_string(&p).unwrap();
        assert!(text.contains("\"handoffLinks\"") && text.contains("\"successorId\": \"suite\"") && text.contains("\"handoffPrompt\": \"Résume.\""));
        let back = load(&p).config;
        assert_eq!(back.handoff_links["parente"], HandoffLink { successor_id: "suite".into(), at: 9 });
        assert_eq!(back.handoff_prompt.as_deref(), Some("Résume."));
        assert!(back.handoff_review && text.contains("\"handoffReview\": true"));
    }

    #[test]
    fn project_archive_roundtrip_and_detach() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("config.json");
        let mut cfg = Config::default();
        cfg.projects.entry("C--p".into()).or_default().archived =
            Some(ProjectArchive { archived_at: 7, session_ids: vec!["a".into(), "b".into()] });
        save(&p, &cfg).unwrap();
        let mut cfg = load(&p).config;
        assert_eq!(cfg.projects["C--p"].archived.as_ref().unwrap().session_ids, vec!["a", "b"]);
        assert_eq!(archived_project_of(&cfg, "b").as_deref(), Some("C--p"));
        assert_eq!(archived_project_of(&cfg, "z"), None);

        // Mise à la Corbeille : retirée de la liste, le projet reste archivé.
        assert!(detach_from_archived_project(&mut cfg, "a", false));
        assert_eq!(cfg.projects["C--p"].archived.as_ref().unwrap().session_ids, vec!["b"]);
        // Restaurée seule : le projet revient.
        assert!(detach_from_archived_project(&mut cfg, "b", true));
        assert!(cfg.projects["C--p"].archived.is_none());
        assert!(!detach_from_archived_project(&mut cfg, "b", true));

        // Ancien fichier sans le champ : projet non archivé.
        fs::write(&p, r#"{"projects":{"C--p":{"displayName":"X"}}}"#).unwrap();
        assert!(load(&p).config.projects["C--p"].archived.is_none());
    }

    fn tool(pattern: &str, command: &str) -> ExternalDiffTool {
        ExternalDiffTool { pattern: pattern.into(), command: command.into() }
    }

    #[test]
    fn external_diff_tool_patterns() {
        let m = |p: &str, path: &str| glob_matches(p, path, false);
        // Sans `/` : nom du fichier, à n'importe quelle profondeur.
        assert!(m("*.uasset", "BP_Hero.uasset"));
        assert!(m("*.uasset", "Content/Blueprints/BP_Hero.uasset"));
        assert!(!m("*.uasset", "Content/BP_Hero.uasset.bak"));
        assert!(!m("*.uasset", "Content/BP_Hero.umap"));
        assert!(m("BP_?ero.uasset", "Content/BP_Hero.uasset"));
        // `**` : zéro ou plusieurs dossiers ; séparateurs Windows acceptés.
        assert!(m("Content/**/*.uasset", "Content/BP_Hero.uasset"));
        assert!(m("Content/**/*.uasset", "Content/A/B/BP_Hero.uasset"));
        assert!(m("Content/**/*.uasset", r"Content\A\BP_Hero.uasset"));
        assert!(!m("Content/**/*.uasset", "Plugins/Content/BP_Hero.uasset"));
        assert!(m("**/Content/**", "Plugins/X/Content/a.uasset"));
        // `*` ne traverse pas `/`.
        assert!(!m("Content/*.uasset", "Content/A/BP_Hero.uasset"));
        // Casse.
        assert!(!m("*.uasset", "Content/BP_Hero.UASSET"));
        assert!(glob_matches("content/**/*.uasset", "Content/A/BP_Hero.UASSET", true));
        // Motif vide : rien.
        assert!(!m("", "a.uasset"));
    }

    #[test]
    fn external_diff_tool_first_match_wins() {
        let tools = vec![tool("Content/Maps/**", "maps"), tool("*.uasset", "unreal"), tool("**/*", "tout")];
        assert_eq!(tool_for(&tools, "Content/Maps/L.uasset").unwrap().command, "maps");
        assert_eq!(tool_for(&tools, "Content/BP.uasset").unwrap().command, "unreal");
        assert_eq!(tool_for(&tools, "src/main.rs").unwrap().command, "tout");
        assert!(tool_for(&tools[..2], "src/main.rs").is_none());
        assert!(tool_for(&[], "a.uasset").is_none());
        // Sous Windows, la casse est ignorée.
        assert_eq!(tool_for(&tools[..2], "Content/BP.UAsset").map(|t| t.command.as_str()), cfg!(windows).then_some("unreal"));
    }

    #[test]
    fn external_diff_tool_expand() {
        let cmd = r#""C:\UE 5.7\UnrealEditor.exe" "C:\Powerz\Powerz.uproject" -diff {old} {new}"#;
        let (old, new) = if cfg!(windows) {
            (r#""%CLAUDE_MANAGER_DIFF_OLD%""#, r#""%CLAUDE_MANAGER_DIFF_NEW%""#)
        } else {
            (r#""$CLAUDE_MANAGER_DIFF_OLD""#, r#""$CLAUDE_MANAGER_DIFF_NEW""#)
        };
        assert_eq!(expand(cmd), format!(r#""C:\UE 5.7\UnrealEditor.exe" "C:\Powerz\Powerz.uproject" -diff {old} {new}"#));
        // Plusieurs occurrences, ou aucune.
        assert_eq!(expand("t {new} {old} {new}"), format!("t {new} {old} {new}"));
        assert_eq!(expand("t"), "t");
    }

    #[test]
    fn external_diff_tools_serde() {
        let cfg: Config = serde_json::from_str(r#"{"projects":{"a":{"displayName":"A"}}}"#).unwrap();
        assert!(cfg.projects["a"].external_diff_tools.is_empty());
        let json = serde_json::to_string(&cfg.projects["a"]).unwrap();
        assert!(!json.contains("externalDiffTools"));
        let prefs: ProjectPrefs =
            serde_json::from_str(r#"{"externalDiffTools":[{"pattern":"*.uasset","command":"ue {old} {new}"}]}"#).unwrap();
        assert_eq!(prefs.external_diff_tools, vec![tool("*.uasset", "ue {old} {new}")]);
        assert!(serde_json::to_string(&prefs).unwrap().contains(r#""externalDiffTools":[{"pattern":"*.uasset""#));
        // L'ancien champ `method` (avant la détection par la commande) est ignoré, puis oublié.
        let legacy: ExternalDiffTool = serde_json::from_str(r#"{"pattern":"*.uasset","command":"ue","method":"unrealEditor"}"#).unwrap();
        assert_eq!(legacy, tool("*.uasset", "ue"));
        assert!(!serde_json::to_string(&legacy).unwrap().contains("method"));
    }

    #[test]
    fn detects_unreal_editor_commands() {
        assert!(opens_unreal_editor(r#""C:\Program Files\UE_5.7\Engine\Binaries\Win64\UnrealEditor.exe" "C:\P\P.uproject" -diff {old} {new}"#));
        assert!(opens_unreal_editor(r"C:\UE\UnrealEditor-Cmd.exe P.uproject -diff {old} {new}"));
        assert!(opens_unreal_editor("  /opt/ue/Engine/Binaries/Linux/UnrealEditor -diff {old} {new}"));
        assert!(opens_unreal_editor("unrealeditor.EXE -diff {old} {new}"));
        assert!(!opens_unreal_editor(r#""C:\Beyond Compare\BCompare.exe" {old} {new}"#));
        // Seul le programme compte, pas un argument.
        assert!(!opens_unreal_editor(r"diff.exe C:\UE\UnrealEditor.exe {old} {new}"));
        assert!(!opens_unreal_editor(""));
    }
}

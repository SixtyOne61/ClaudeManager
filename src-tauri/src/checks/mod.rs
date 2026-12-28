//! Vérifications de fin de tour (tests, build…) lancées par l'app à la place de l'agent : un
//! succès ne coûte aucun jeton, un échec n'est envoyé à Claude que sur un clic
//! (ADR 0013) ou, si le projet l'active, par la correction automatique (ADR 0017, src/autoFixLoop.ts).
//!
//! 1. Hook, au début du tour : photo de l'arbre de travail (turn.rs). Sans photo (Perforce), les
//!    fichiers écrits par le shell sont retrouvés à la fin du tour par leur date.
//! 2. Hook `Stop`, vu par l'app ([`on_activity`], appelé par l'observateur des états) : fichiers
//!    modifiés pendant le tour → commandes **validées** dont un motif correspond ([`select`]) →
//!    lancées l'une après l'autre dans le dossier de la conversation, une seule conversation à
//!    la fois par dossier.
//! 3. L'agent retravaille : les vérifications en cours sont arrêtées, et leurs fichiers
//!    s'ajoutent à ceux de la fin de tour suivante (ils n'ont pas été vérifiés).
//!
//! Avant chaque lancement, une commande dont un script npm a changé, ou qui a disparu, est
//! suspendue ; ces écarts et les commandes nouvelles sont proposés, jamais appliqués seuls
//! (drift.rs). Si rien n'est détecté, Claude peut chercher, sur un clic (ask.rs).
//!
//! Projet sans réglage : au premier tour qui modifie du code, une liste détectée (detect/) est
//! proposée par le moteur de suggestions ([`propose`]) ; rien n'est lancé avant sa validation.
//!
//! Jamais pour une conversation de la file du Chantier, un reviewer, ni pendant une boucle de
//! review. Un tour où il n'y a rien à lancer, même réglage coupé, est signalé à l'interface ([`TurnUnchecked`]) :
//! il arrête une correction automatique (ADR 0017). Les résultats ne vivent qu'en mémoire (rien dans le `.jsonl`).

pub mod ask;
pub mod detect;
pub mod drift;
pub mod runner;
pub mod turn;

use crate::activity::{Activity, State};
use crate::config::{glob_matches, Config};
use runner::Outcome;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// Évènement : les vérifications d'une conversation ont changé ([`TurnChecksEvent`]).
const EVT_CHECKS: &str = "turn-checks-changed";
/// Évènement : un tour est fini sans rien à vérifier ([`TurnUnchecked`]).
const EVT_UNCHECKED: &str = "turn-unchecked";

/// Réglage d'un projet (`ProjectPrefs::checks`).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectChecks {
    pub enabled: bool,
    pub items: Vec<Check>,
    /// « Ignorer » sur la liste proposée : plus rien n'est proposé pour ce projet.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub dismissed: bool,
    /// Écarts refusés ([`drift::Drift::key`]) : pas reproposés tant qu'ils ne changent pas.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub refused: Vec<String>,
    /// Correction automatique : l'app envoie elle-même les erreurs à Claude (ADR 0017).
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub auto_fix: bool,
    #[serde(skip_serializing_if = "AutoFixMax::is_default")]
    pub auto_fix_max: AutoFixMax,
}

/// Nombre maximal d'envois de la correction automatique, toujours de 1 à 5 (mêmes bornes dans
/// src/autoFix.ts).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(from = "f64")]
pub struct AutoFixMax(u8);

impl Default for AutoFixMax {
    fn default() -> Self {
        Self(2)
    }
}

impl From<f64> for AutoFixMax {
    fn from(n: f64) -> Self {
        Self(n.clamp(1.0, 5.0) as u8)
    }
}

impl AutoFixMax {
    fn is_default(&self) -> bool {
        *self == Self::default()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Check {
    pub command: String,
    /// Dossier relatif à la racine du projet (vide : la racine).
    pub dir: String,
    /// Globs sur le chemin relatif à la racine (voir [`glob_matches`]).
    pub patterns: Vec<String>,
    /// Validée par l'utilisateur : sans cela, jamais lancée.
    pub validated: bool,
    /// Scripts npm qu'elle lance, tels que validés (voir detect/scripts.rs). S'ils changent, elle
    /// est suspendue.
    #[serde(skip_serializing_if = "detect::Scripts::is_empty")]
    pub scripts: detect::Scripts,
}

/// Commande et dossier : ce que l'utilisateur a validé.
type CheckId = (String, String);

impl Check {
    fn id(&self) -> CheckId {
        (self.command.trim().to_string(), self.dir.trim().to_string())
    }

    fn triggered_by(&self, files: &[String]) -> bool {
        self.patterns.iter().any(|p| files.iter().any(|f| glob_matches(p, f, cfg!(windows))))
    }
}

impl ProjectChecks {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }

    /// Une liste peut être proposée au projet du dossier `root` : aucune commande, pas de refus,
    /// et règle active.
    pub fn undecided(cfg: &Config, root: &str) -> bool {
        !cfg.suggestions.disabled.iter().any(|d| d == crate::suggestions::RULE_CHECKS)
            && crate::vcs::project_pref(cfg, root, |p| Some(p.checks.clone()).filter(|c| !c.is_empty())).is_none_or(|c| c.items.is_empty() && !c.dismissed)
    }

    /// Réglage complet du projet du dossier `root`, commandes décochées comprises.
    pub fn saved(cfg: &Config, root: &str) -> Option<Self> {
        crate::vcs::project_pref(cfg, root, |p| Some(p.checks.clone()).filter(|c| !c.is_empty()))
    }

    /// Vérifications actives du projet du dossier `root` (celles du projet parent pour un
    /// worktree), réduites aux commandes validées qui ont un motif : la consigne n'annonce que
    /// ce qui peut être lancé. `None` : coupées, ou rien à lancer.
    pub fn of(cfg: &Config, root: &str) -> Option<Self> {
        let mut checks = Self::saved(cfg, root)?;
        checks.items.retain(|c| c.validated && !c.command.trim().is_empty() && c.patterns.iter().any(|p| !p.trim().is_empty()));
        (checks.enabled && !checks.items.is_empty()).then_some(checks)
    }
}

/// Commandes validées dont un motif correspond à l'un des fichiers modifiés, et celles de `retry`
/// si un fichier quelconque a changé.
fn select(checks: &ProjectChecks, files: &[String], retry: &[CheckId]) -> Vec<Check> {
    checks.items.iter().filter(|c| c.validated && (c.triggered_by(files) || (!files.is_empty() && retry.contains(&c.id())))).cloned().collect()
}

/// Un échec envoyé à Claude (`retry`) ne fait pas partie des commandes relancées.
fn misses(retry: &[CheckId], selected: &[Check]) -> bool {
    retry.iter().any(|id| !selected.iter().any(|c| c.id() == *id))
}

/// Texte ajouté au contexte d'une nouvelle conversation.
fn consigne(checks: &ProjectChecks) -> String {
    let list: String = checks
        .items
        .iter()
        .map(|c| {
            let dir = c.dir.trim();
            let place = if dir.is_empty() { String::new() } else { format!(" (dans `{dir}`)") };
            format!("- `{}`{place}, si un fichier {} a changé\n", c.command.trim(), c.patterns.join(", "))
        })
        .collect();
    format!(
        "Claude Manager, l'application où tourne cette conversation, lance elle-même ces vérifications à la fin de chacun de tes tours, selon les fichiers que tu as modifiés :\n{list}\nNe les lance donc pas toi-même, même pour confirmer ton travail en fin de tâche. Exceptions : l'utilisateur te le demande, ou un test ciblé t'aide à déboguer. L'utilisateur voit le résultat et t'envoie les erreurs s'il y en a ; ne dis pas que ces vérifications passent, tu ne connais pas leur résultat."
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CheckState {
    Pending,
    Running,
    Passed,
    Failed,
    TimedOut,
    /// Programme, script ou dossier introuvable : le réglage est à corriger.
    NotRunnable,
    Cancelled,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckResult {
    pub command: String,
    pub dir: String,
    pub state: CheckState,
    pub code: Option<i32>,
    /// Fin de la sortie d'un échec.
    pub output: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RunState {
    /// Une autre conversation du même dossier vérifie.
    Waiting,
    Running,
    Passed,
    Failed,
    Cancelled,
}

/// Vérifications d'un tour, telles que l'interface les affiche.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnChecks {
    pub session_id: String,
    /// Fin du tour vérifié (ms depuis 1970).
    pub at: u64,
    pub state: RunState,
    pub results: Vec<CheckResult>,
    /// Une commande à lancer a été suspendue entre-temps, ou un échec envoyé à Claude n'a pas pu
    /// être relancé (suspendu ou retiré) : même si le reste réussit, le bilan est incomplet.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub missed: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct TurnChecksEvent {
    session_id: String,
    /// `None` : plus rien à afficher.
    checks: Option<TurnChecks>,
}

/// Tour fini sans vérification à lancer, y compris quand elles sont coupées.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct TurnUnchecked {
    session_id: String,
    /// Fin du tour (ms depuis 1970).
    at: u64,
    /// L'agent a modifié au moins un fichier pendant ce tour, ou on ne le sait pas (tour pas suivi).
    changed: bool,
}

/// Dossier d'une vérification sous `root`. `None` : absent, ou hors de `root`.
fn resolve_dir(root: &Path, dir: &str) -> Option<PathBuf> {
    let dir = dir.trim().replace('\\', "/");
    let rel = Path::new(&dir);
    let inside = rel.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir));
    let path = root.join(rel);
    (inside && path.is_dir()).then_some(path)
}

fn run_check(root: &Path, check: &Check, cancelled: impl Fn() -> bool) -> CheckResult {
    let result = |state, code, output: &str| CheckResult { command: check.command.clone(), dir: check.dir.clone(), state, code, output: runner::tail(output) };
    let Some(cwd) = resolve_dir(root, &check.dir) else {
        return result(CheckState::NotRunnable, None, "");
    };
    match runner::run(check.command.trim(), &cwd, runner::TIMEOUT, cancelled) {
        Outcome::Passed => result(CheckState::Passed, Some(0), ""),
        Outcome::Failed { code, output } if not_runnable(&check.command, &cwd, code, &output) => result(CheckState::NotRunnable, code, &output),
        Outcome::Failed { code, output } => result(CheckState::Failed, code, &output),
        Outcome::TimedOut { output } => result(CheckState::TimedOut, None, &output),
        Outcome::Cancelled => result(CheckState::Cancelled, None, ""),
        Outcome::NotStarted { error } => result(CheckState::NotRunnable, None, &error),
        Outcome::Lost { error, output } => result(CheckState::Failed, None, &format!("{output}\n{error}")),
    }
}

/// Cet échec vient-il d'un programme ou d'un script introuvable, et non des tests ? Le code de
/// sortie ne suffit pas : `cmd` rend 1 dans les deux cas.
fn not_runnable(command: &str, cwd: &Path, code: Option<i32>, output: &str) -> bool {
    // `sh` et les fichiers de commandes Windows ont un code réservé.
    if code == Some(127) || code == Some(9009) || !program_found(command, cwd) {
        return true;
    }
    // Script absent de `package.json` (npm, pnpm, yarn, bun), sous-commande cargo inconnue.
    let last: Vec<&str> = output.lines().map(str::trim).filter(|l| !l.is_empty()).rev().take(12).collect();
    last.iter().any(|l| {
        let l = l.to_lowercase();
        l.contains("missing script:")
            || l.contains("err_pnpm_no_script")
            || l.contains("couldn't find a script named")
            || l.contains("script not found \"")
            || l.starts_with("error: no such command")
            // Programme lancé par un script npm : `cmd` anglais et français.
            || (l.starts_with('\'') && (l.contains("is not recognized as an internal or external command") || l.contains("n'est pas reconnu en tant que commande")))
    })
}

/// Le programme en tête de `command` existe-t-il ? Vrai dans le doute (commande interne du shell,
/// variable, syntaxe composée).
fn program_found(command: &str, cwd: &Path) -> bool {
    const BUILTINS: [&str; 24] = [
        "cd", "chdir", "call", "set", "if", "for", "echo", "type", "exit", "start", "pushd", "popd", "del", "copy", "dir", "rem", "export", "test", "source", "exec",
        "command", "true", "false", "time",
    ];
    let command = command.trim_start();
    let program = match command.strip_prefix('"') {
        Some(rest) => rest.split('"').next().unwrap_or(""),
        None => command.split(|c: char| c.is_whitespace() || "&|;<>".contains(c)).next().unwrap_or(""),
    };
    if program.is_empty() || program.contains(['=', '%', '$', '(', '{', '[', '!', '@', '~', '\'']) || BUILTINS.contains(&program.to_lowercase().as_str()) {
        return true;
    }
    let mut names = vec![program.to_string()];
    if cfg!(windows) {
        let ext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
        names.extend(ext.split(';').filter(|e| !e.is_empty()).map(|e| format!("{program}{e}")));
    }
    let local = program.contains(['/', '\\']);
    names.iter().any(|n| ((local || cfg!(windows)) && cwd.join(n).is_file()) || (!local && crate::process::in_path(n).is_some()))
}

/// Travail de fin de tour d'une conversation : annulation, et fichiers à vérifier une fois connus.
#[derive(Default)]
struct Job {
    cancel: AtomicBool,
    /// Arrêté parce que l'agent retravaille : ses fichiers restent à vérifier.
    superseded: AtomicBool,
    files: Mutex<Vec<String>>,
}

#[derive(Default)]
struct Inner {
    jobs: HashMap<String, Arc<Job>>,
    views: HashMap<String, TurnChecks>,
    /// Fichiers dont la vérification a été arrêtée par un nouveau tour.
    pending: HashMap<String, Vec<String>>,
    /// Échecs envoyés à Claude : relancés après sa correction, même si elle porte sur un fichier
    /// hors de leurs motifs (`package.json`…). Gardés jusqu'à ce que la relance aille au bout.
    retry: HashMap<String, Vec<CheckId>>,
    /// Dernière fin de tour traitée (l'observateur peut signaler deux fois la même).
    last_stop: HashMap<String, u64>,
}

impl Inner {
    /// L'agent retravaille. Renvoie vrai si l'affichage a changé. Un échec reste affiché
    /// jusqu'aux prochaines vérifications.
    fn new_turn(&mut self, id: &str) -> bool {
        if let Some(job) = self.jobs.remove(id) {
            // Arrêt déjà demandé par l'utilisateur : ses fichiers ne reviennent pas.
            if !job.cancel.swap(true, Ordering::Relaxed) {
                job.superseded.store(true, Ordering::Relaxed);
                let files = std::mem::take(&mut *job.files.lock().unwrap());
                self.pending.entry(id.to_string()).or_default().extend(files);
            }
            return self.views.remove(id).is_some();
        }
        match self.views.get(id) {
            Some(v) if v.state != RunState::Failed => self.views.remove(id).is_some(),
            _ => false,
        }
    }

    /// Fin de tour à `at` : nouveau travail, ou `None` si elle est déjà traitée.
    fn stop(&mut self, id: &str, at: u64) -> Option<Arc<Job>> {
        if self.last_stop.insert(id.to_string(), at) == Some(at) {
            return None;
        }
        let job = Arc::new(Job::default());
        if let Some(old) = self.jobs.insert(id.to_string(), job.clone()) {
            old.cancel.store(true, Ordering::Relaxed);
        }
        Some(job)
    }

    /// Fichiers du tour connus : y ajoute ceux restés à vérifier. Si l'agent a retravaillé
    /// entre-temps, ils attendent la fin de tour suivante.
    fn files_known(&mut self, id: &str, job: &Job, mut files: Vec<String>) -> Vec<String> {
        if job.superseded.load(Ordering::Relaxed) {
            self.pending.entry(id.to_string()).or_default().extend(files);
            return Vec::new();
        }
        files.extend(self.pending.remove(id).unwrap_or_default());
        files.sort();
        files.dedup();
        *job.files.lock().unwrap() = files.clone();
        files
    }

    /// Les erreurs affichées ont été envoyées à Claude.
    fn sent(&mut self, id: &str) {
        let Some(view) = self.views.get(id) else { return };
        let failed = view.results.iter().filter(|r| matches!(r.state, CheckState::Failed | CheckState::TimedOut));
        self.retry.insert(id.to_string(), failed.map(|r| (r.command.clone(), r.dir.clone())).collect());
    }

    /// Vérifications finies, ou arrêtées par l'utilisateur. Arrêtées par un nouveau tour, elles
    /// restent à relancer.
    fn finished(&mut self, id: &str, job: &Job) {
        if !job.superseded.load(Ordering::Relaxed) {
            self.retry.remove(id);
        }
    }

    fn is_current(&self, id: &str, job: &Arc<Job>) -> bool {
        self.jobs.get(id).is_some_and(|j| Arc::ptr_eq(j, job))
    }

    /// Rien à lancer à la fin de ce tour : ce qu'il faut en dire à l'interface. `None` si un
    /// nouveau tour a pris la suite.
    fn unchecked(&self, id: &str, job: &Arc<Job>, at: u64, changed: bool) -> Option<TurnUnchecked> {
        self.is_current(id, job).then(|| TurnUnchecked { session_id: id.into(), at, changed })
    }
}

/// Vérifications de fin de tour de toutes les conversations (état géré par Tauri).
#[derive(Default)]
pub struct TurnChecksManager {
    inner: Mutex<Inner>,
    /// Dossiers où une conversation vérifie.
    busy: Mutex<HashSet<String>>,
    /// Commandes impossibles à lancer, avec leur dossier : suspendues jusqu'à une nouvelle
    /// validation. Oubliées à la fermeture de l'app, sauf si l'écart a été refusé.
    broken: Mutex<HashSet<(String, CheckId)>>,
}

/// Dossier réservé, libéré à la fin.
struct Folder<'a> {
    busy: &'a Mutex<HashSet<String>>,
    key: String,
}

impl Drop for Folder<'_> {
    fn drop(&mut self) {
        self.busy.lock().unwrap().remove(&self.key);
    }
}

impl TurnChecksManager {
    fn try_folder(&self, root: &str) -> Option<Folder<'_>> {
        let key = crate::fsutil::path_key(root);
        let free = self.busy.lock().unwrap().insert(key.clone());
        // Pas `then_some` : un `Folder` construit pour rien libérerait le dossier en disparaissant.
        if free { Some(Folder { busy: &self.busy, key }) } else { None }
    }

    fn is_broken(&self, root: &str, check: &Check) -> bool {
        self.broken.lock().unwrap().contains(&(crate::fsutil::path_key(root), check.id()))
    }

    /// Fermeture de l'app : arrête les commandes et attend un instant leur fin.
    pub fn stop_all(&self) {
        for job in self.inner.lock().unwrap().jobs.values() {
            job.cancel.store(true, Ordering::Relaxed);
        }
        let start = Instant::now();
        while !self.busy.lock().unwrap().is_empty() && start.elapsed() < Duration::from_secs(3) {
            std::thread::sleep(Duration::from_millis(50));
        }
    }
}

/// Ce qui est proposé dans une conversation.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Proposal {
    /// Dossier du projet (le parent pour un worktree).
    pub root: String,
    /// Projet sans réglage : liste détectée (vide : rien trouvé, Claude peut chercher).
    pub items: Vec<Check>,
    /// Projet réglé : écarts avec sa liste.
    pub drifts: Vec<drift::Drift>,
    /// `drifts` vient d'une recherche demandée à Claude (ask.rs).
    pub asked: bool,
}

/// Listes proposées, par conversation (en mémoire : redétectées au besoin après un redémarrage).
#[derive(Default)]
pub struct ProposalStore(Mutex<HashMap<String, Proposal>>);

impl ProposalStore {
    pub fn all(&self) -> HashMap<String, Proposal> {
        self.0.lock().unwrap().clone()
    }
}

/// Dossier du projet : le parent pour un worktree.
fn project_root(root: &str) -> String {
    crate::worktrees::detect(root).map_or_else(|| root.to_string(), |(parent, _)| parent)
}

fn launchable(root: &Path, c: &Check) -> bool {
    resolve_dir(root, &c.dir).is_some_and(|d| program_found(&c.command, &d))
}

/// Fichier de code : sa modification justifie de chercher des vérifications.
fn is_code(path: &str) -> bool {
    const EXT: [&str; 40] = [
        "rs", "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "vue", "svelte", "py", "go", "c", "h", "cc", "cpp", "cxx", "hpp", "cs", "fs", "vb", "java", "kt", "scala", "swift",
        "m", "mm", "rb", "php", "lua", "dart", "ex", "exs", "erl", "hs", "ml", "zig", "gd", "clj",
    ];
    Path::new(path).extension().is_some_and(|e| EXT.contains(&e.to_string_lossy().to_lowercase().as_str()))
}

/// Fin d'un tour dans un projet sans réglage : propose une liste si l'un de ses motifs
/// correspond à un fichier modifié, ou une recherche par Claude si rien n'est détecté. Jamais
/// hors projet.
fn propose(app: &AppHandle, id: &str, turn: &turn::TurnStart) {
    let store = app.state::<ProposalStore>();
    let files = turn.changed_files();
    if files.is_empty() || store.0.lock().unwrap().get(id).is_some_and(|p| p.asked || !p.items.is_empty()) {
        return;
    }
    let root = project_root(&turn.root);
    let state = app.state::<crate::AppState>();
    if state.paths.is_no_project(&root) {
        return;
    }
    let mut items = detect::detect(Path::new(&root), state.scanner.root(), &app.state::<detect::HistoryCache>(), crate::fsutil::now_ms());
    items.retain(|c| launchable(Path::new(&root), c));
    if items.iter().any(|c| c.triggered_by(&files)) || (items.is_empty() && files.iter().any(|f| is_code(f))) {
        store.0.lock().unwrap().insert(id.to_string(), Proposal { root, items, ..Default::default() });
        crate::emit_suggestions(app);
    }
}

/// Fin d'un tour dans un projet réglé : écarts entre sa liste et ce qu'il contient aujourd'hui.
/// `checks` : réglage complet ([`ProjectChecks::saved`]).
fn propose_drifts(app: &AppHandle, id: &str, root: &str, checks: &ProjectChecks) {
    let store = app.state::<ProposalStore>();
    let project = project_root(root);
    let state = app.state::<crate::AppState>();
    let known = detect::candidates(Path::new(&project), state.scanner.root(), &app.state::<detect::HistoryCache>(), crate::fsutil::now_ms(), false);
    let manager = app.state::<TurnChecksManager>();
    let drifts = drift::drifts(Path::new(root), Path::new(&project), checks, known, |c| manager.is_broken(root, c));
    {
        let mut all = store.0.lock().unwrap();
        // La réponse de Claude attend toujours celle de l'utilisateur.
        if all.get(id).is_some_and(|p| p.asked) {
            return;
        }
        let changed = if drifts.is_empty() {
            all.remove(id).is_some()
        } else {
            let next = Proposal { root: project, drifts, ..Default::default() };
            all.insert(id.to_string(), next.clone()) != Some(next)
        };
        if !changed {
            return;
        }
    }
    crate::emit_suggestions(app);
}

fn emit(app: &AppHandle, session_id: &str, checks: Option<TurnChecks>) {
    let _ = app.emit(EVT_CHECKS, TurnChecksEvent { session_id: session_id.into(), checks });
}

/// L'état d'une conversation ouverte dans l'app a changé.
pub fn on_activity(app: &AppHandle, a: &Activity) {
    let manager = app.state::<TurnChecksManager>();
    if a.state == State::Running {
        if manager.inner.lock().unwrap().new_turn(&a.session_id) {
            emit(app, &a.session_id, None);
        }
    } else if a.event == "Stop" {
        let Some(job) = manager.inner.lock().unwrap().stop(&a.session_id, a.at) else { return };
        let (app, id, at) = (app.clone(), a.session_id.clone(), a.at);
        std::thread::spawn(move || {
            let launched = run_turn(&app, &id, at, &job);
            let manager = app.state::<TurnChecksManager>();
            let mut inner = manager.inner.lock().unwrap();
            // Sans ce signal, une correction automatique resterait affichée en cours.
            if let Some(turn) = launched.err().and_then(|changed| inner.unchecked(&id, &job, at, changed)) {
                let _ = app.emit(EVT_UNCHECKED, turn);
            }
            if inner.is_current(&id, &job) {
                inner.jobs.remove(&id);
            }
        });
    }
}

/// `Err` : rien à lancer, avec [`TurnUnchecked::changed`].
fn run_turn(app: &AppHandle, id: &str, at: u64, job: &Arc<Job>) -> Result<(), bool> {
    let manager = app.state::<TurnChecksManager>();
    let state = app.state::<crate::AppState>();
    let app_dir = &state.paths.app_dir;
    let Some(turn) = turn::load(app_dir, id).filter(|t| !t.excluded && t.started_at < at) else { return Err(true) };
    // `saved` : la liste entière, pour les écarts (une commande décochée n'est pas à reproposer) ;
    // `checks` : seulement ce qui peut être lancé.
    let (saved, checks, undecided) = {
        let cfg = state.config.lock().unwrap();
        (ProjectChecks::saved(&cfg, &turn.root).unwrap_or_default(), ProjectChecks::of(&cfg, &turn.root), ProjectChecks::undecided(&cfg, &turn.root))
    };
    if checks.is_none() && !undecided {
        return Err(true);
    }
    let in_loop = crate::review::state::load(app_dir, id).is_some_and(|r| r.phase == crate::review::state::Phase::Loop);
    if in_loop || turn::is_excluded(app_dir, id) {
        return Err(true);
    }
    let Some(checks) = checks else {
        propose(app, id, &turn);
        return Err(true);
    };
    let mut files = turn.changed_files();
    if turn.snapshot.is_none() {
        files.extend(turn.written_files(|f| checks.items.iter().any(|c| c.triggered_by(std::slice::from_ref(&f.to_string())))));
    }
    // Avant d'y ajouter les fichiers d'un tour précédent, restés à vérifier.
    let changed = !files.is_empty();
    let files = manager.inner.lock().unwrap().files_known(id, job, files);
    let retry = manager.inner.lock().unwrap().retry.get(id).cloned().unwrap_or_default();
    let root = Path::new(&turn.root);
    // Avant tout lancement : une commande qui a changé n'est plus celle qui a été validée.
    propose_drifts(app, id, &turn.root, &saved);
    let mut runnable = checks.clone();
    runnable.items.retain(|c| drift::suspension(root, c, &checks.refused, manager.is_broken(&turn.root, c)).is_none());
    let selected = select(&runnable, &files, &retry);
    if selected.is_empty() {
        return Err(changed);
    }
    let results = selected.iter().map(|c| CheckResult { command: c.command.clone(), dir: c.dir.clone(), state: CheckState::Pending, code: None, output: String::new() });
    let mut view = TurnChecks { session_id: id.into(), at, state: RunState::Waiting, results: results.collect(), missed: misses(&retry, &selected) };
    // Affiche l'avancement, sauf si un nouveau tour a pris la suite.
    let show = |view: &TurnChecks| {
        let mut inner = manager.inner.lock().unwrap();
        if inner.is_current(id, job) {
            inner.views.insert(id.to_string(), view.clone());
            emit(app, id, Some(view.clone()));
        }
    };
    let cancelled = || job.cancel.load(Ordering::Relaxed);
    let mut folder = manager.try_folder(&turn.root);
    if folder.is_none() {
        show(&view);
    }
    while folder.is_none() && !cancelled() {
        std::thread::sleep(Duration::from_millis(200));
        folder = manager.try_folder(&turn.root);
    }
    view.state = RunState::Running;
    // De nouveaux écarts sont à proposer.
    let mut stale = false;
    for (i, check) in selected.iter().enumerate() {
        if cancelled() {
            break;
        }
        // Script changé pendant les vérifications précédentes.
        if drift::status(root, check) != drift::Status::Same {
            view.results[i].state = CheckState::Cancelled;
            view.missed = true;
            stale = true;
            continue;
        }
        view.results[i].state = CheckState::Running;
        show(&view);
        view.results[i] = run_check(root, check, cancelled);
        if view.results[i].state == CheckState::NotRunnable {
            manager.broken.lock().unwrap().insert((crate::fsutil::path_key(&turn.root), check.id()));
            stale = true;
        }
    }
    drop(folder);
    if stale {
        propose_drifts(app, id, &turn.root, &saved);
    }
    manager.inner.lock().unwrap().finished(id, job);
    view.state = finish(&mut view.results);
    show(&view);
    Ok(())
}

/// Bilan : une commande qui n'a pas tourné est notée interrompue.
fn finish(results: &mut [CheckResult]) -> RunState {
    for r in results.iter_mut().filter(|r| r.state == CheckState::Pending) {
        r.state = CheckState::Cancelled;
    }
    let any = |states: &[CheckState]| results.iter().any(|r| states.contains(&r.state));
    if any(&[CheckState::Failed, CheckState::TimedOut, CheckState::NotRunnable]) {
        RunState::Failed
    } else if any(&[CheckState::Cancelled]) {
        RunState::Cancelled
    } else {
        RunState::Passed
    }
}

pub mod commands {
    use super::*;

    #[tauri::command]
    pub fn turn_checks_list(manager: tauri::State<TurnChecksManager>) -> Vec<TurnChecks> {
        manager.inner.lock().unwrap().views.values().cloned().collect()
    }

    /// « Interrompre », ou onglet fermé.
    #[tauri::command]
    pub fn turn_checks_cancel(manager: tauri::State<TurnChecksManager>, session_id: String) {
        if let Some(job) = manager.inner.lock().unwrap().jobs.get(&session_id) {
            job.cancel.store(true, Ordering::Relaxed);
        }
    }

    /// Pour chaque vérification de `items`, pourquoi elle est suspendue (`null` : elle ne l'est
    /// pas). `project` : dossier du projet.
    #[tauri::command(async)]
    pub fn checks_suspensions(app: AppHandle, project: String, items: Vec<Check>) -> Vec<Option<drift::Suspension>> {
        let refused = {
            let state = app.state::<crate::AppState>();
            let cfg = state.config.lock().unwrap();
            crate::vcs::project_pref(&cfg, &project, |p| Some(p.checks.refused.clone())).unwrap_or_default()
        };
        let manager = app.state::<TurnChecksManager>();
        items.iter().map(|c| drift::suspension(Path::new(&project), c, &refused, manager.is_broken(&project, c))).collect()
    }

    /// L'utilisateur valide cette commande : renvoie le texte des scripts à retenir avec elle, et
    /// oublie qu'elle était impossible à lancer.
    #[tauri::command(async)]
    pub fn checks_retain(app: AppHandle, project: String, command: String, dir: String) -> detect::Scripts {
        let check = Check { command, dir, ..Default::default() };
        app.state::<TurnChecksManager>().broken.lock().unwrap().retain(|(_, id)| *id != check.id());
        for p in app.state::<ProposalStore>().0.lock().unwrap().values_mut() {
            p.drifts.retain(|d| d.kind != drift::Kind::Broken || d.before.as_ref().is_none_or(|b| b.id() != check.id()));
        }
        crate::emit_suggestions(&app);
        detect::scripts(Path::new(&project), &check.dir, &check.command)
    }

    /// L'utilisateur a répondu aux écarts proposés dans cette conversation.
    #[tauri::command]
    pub fn checks_answered(app: AppHandle, session_id: String) {
        app.state::<ProposalStore>().0.lock().unwrap().remove(&session_id);
        crate::emit_suggestions(&app);
    }

    /// Consigne de la conversation qui cherche les vérifications (ask.rs).
    #[tauri::command]
    pub fn checks_search_prompt() -> &'static str {
        ask::PROMPT
    }

    /// Lit la réponse à cette consigne et propose ce qu'elle contient dans la même conversation.
    /// Renvoie le nombre de commandes proposées ; `null` : réponse absente ou illisible.
    #[tauri::command(async)]
    pub fn checks_search_result(app: AppHandle, session_id: String, project: String) -> Result<Option<usize>, String> {
        crate::actions::validate_session_id(&session_id)?;
        let state = app.state::<crate::AppState>();
        let Some(path) = crate::conversation::locate(state.scanner.root(), &session_id, Some(&project)) else { return Ok(None) };
        let entries = crate::conversation::read_chunk(&path, 0, 0).entries;
        let Some(found) = crate::handoff::last_reply(&entries, ask::PROMPT).and_then(|r| ask::parse(&r)) else { return Ok(None) };
        let checks = {
            let cfg = state.config.lock().unwrap();
            crate::vcs::project_pref(&cfg, &project, |p| Some(p.checks.clone())).unwrap_or_default()
        };
        let drifts = ask::proposals(Path::new(&project), found, &checks);
        let count = drifts.len();
        if count > 0 {
            app.state::<ProposalStore>().0.lock().unwrap().insert(session_id, Proposal { root: project, drifts, asked: true, ..Default::default() });
            crate::emit_suggestions(&app);
        }
        Ok(Some(count))
    }

    /// Ferme le résultat affiché (sans effet pendant les vérifications). `sent` : ses erreurs
    /// viennent d'être envoyées à Claude.
    #[tauri::command]
    pub fn turn_checks_dismiss(app: AppHandle, manager: tauri::State<TurnChecksManager>, session_id: String, sent: bool) {
        let mut inner = manager.inner.lock().unwrap();
        if sent {
            inner.sent(&session_id);
        }
        if !inner.jobs.contains_key(&session_id) && inner.views.remove(&session_id).is_some() {
            emit(&app, &session_id, None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_code_calls_for_a_search() {
        assert!(is_code("src/a.TS") && is_code("x.cpp"));
        assert!(!is_code("README.md") && !is_code("package.json") && !is_code("Makefile"));
    }

    fn check(command: &str, patterns: &[&str], validated: bool) -> Check {
        Check { command: command.into(), dir: String::new(), patterns: patterns.iter().map(|p| p.to_string()).collect(), validated, ..Default::default() }
    }

    fn files(list: &[&str]) -> Vec<String> {
        list.iter().map(|f| f.to_string()).collect()
    }

    #[test]
    fn selects_by_changed_files() {
        let checks = ProjectChecks {
            enabled: true,
            items: vec![check("npm test", &["*.ts", "*.tsx"], true), check("cargo test", &["src-tauri/**/*.rs"], true), check("rm -rf x", &["*"], false), check("vide", &[], true)],
            ..Default::default()
        };
        let commands = |f: &[&str]| select(&checks, &files(f), &[]).into_iter().map(|c| c.command).collect::<Vec<_>>();
        assert_eq!(commands(&["src/a/b.tsx"]), ["npm test"]);
        assert_eq!(commands(&["src-tauri/src/vcs/git.rs", "x.ts"]), ["npm test", "cargo test"]);
        assert!(commands(&["README.md"]).is_empty());
        assert!(commands(&["other/x.rs"]).is_empty());
        assert!(commands(&[]).is_empty());
        // Échec envoyé à Claude : relancé si un fichier quelconque a changé, toujours s'il est validé.
        let retry = [("npm test".to_string(), String::new()), ("rm -rf x".to_string(), String::new())];
        let again = |f: &[&str]| select(&checks, &files(f), &retry).into_iter().map(|c| c.command).collect::<Vec<_>>();
        assert_eq!(again(&["package.json"]), ["npm test"]);
        assert!(again(&[]).is_empty());
    }

    #[test]
    fn sent_failures_are_retried_until_checked() {
        let r = |command: &str, state| CheckResult { command: command.into(), dir: String::new(), state, code: None, output: String::new() };
        let results = vec![r("a", CheckState::Failed), r("b", CheckState::Passed), r("c", CheckState::NotRunnable)];
        let mut inner = Inner::default();
        inner.views.insert("s".into(), TurnChecks { session_id: "s".into(), at: 1, state: RunState::Failed, results, missed: false });
        inner.sent("s");
        assert_eq!(inner.retry["s"], [("a".to_string(), String::new())]);
        // Relance arrêtée par un nouveau tour : encore à faire.
        let job = inner.stop("s", 2).unwrap();
        inner.new_turn("s");
        inner.finished("s", &job);
        assert!(inner.retry.contains_key("s"));
        let job = inner.stop("s", 3).unwrap();
        inner.finished("s", &job);
        assert!(inner.retry.is_empty());
    }

    #[test]
    fn check_without_pattern_is_not_announced() {
        let root = if cfg!(windows) { r"C:\p" } else { "/p" };
        let mut cfg = Config::default();
        let items = vec![check("npm test", &["*.ts"], true), check("sans-motif", &[], true)];
        let prefs = crate::config::ProjectPrefs { checks: ProjectChecks { enabled: true, items, ..Default::default() }, ..Default::default() };
        cfg.projects.insert(crate::sessions::encode_project_path(root), prefs);
        let text = consigne(&ProjectChecks::of(&cfg, root).unwrap());
        assert!(text.contains("npm test") && !text.contains("sans-motif"));
    }

    #[test]
    fn unvalidated_or_disabled_is_never_active() {
        let root = if cfg!(windows) { r"C:\p" } else { "/p" };
        let of = |enabled, validated| {
            let mut cfg = Config::default();
            let prefs = crate::config::ProjectPrefs { checks: ProjectChecks { enabled, items: vec![check("npm test", &["*.ts"], validated)], ..Default::default() }, ..Default::default() };
            cfg.projects.insert(crate::sessions::encode_project_path(root), prefs);
            let sep = std::path::MAIN_SEPARATOR;
            // Un worktree prend le réglage de son projet.
            let worktree = ProjectChecks::of(&cfg, &format!("{root}{sep}.claude{sep}worktrees{sep}w"));
            let own = ProjectChecks::of(&cfg, root);
            assert_eq!(own, worktree);
            own.is_some()
        };
        assert!(of(true, true));
        assert!(!of(true, false));
        assert!(!of(false, true));
    }

    #[test]
    fn a_list_is_proposed_only_without_setting() {
        let root = if cfg!(windows) { r"C:\p" } else { "/p" };
        let undecided = |checks: ProjectChecks| {
            let mut cfg = Config::default();
            cfg.projects.insert(crate::sessions::encode_project_path(root), crate::config::ProjectPrefs { checks, ..Default::default() });
            let sep = std::path::MAIN_SEPARATOR;
            let own = ProjectChecks::undecided(&cfg, root);
            assert_eq!(own, ProjectChecks::undecided(&cfg, &format!("{root}{sep}.claude{sep}worktrees{sep}w")));
            own
        };
        assert!(undecided(ProjectChecks::default()));
        assert!(undecided(ProjectChecks { enabled: true, ..Default::default() }));
        // Commandes saisies, même coupées ou pas encore validées ; ou liste ignorée.
        assert!(!undecided(ProjectChecks { items: vec![check("npm test", &["*.ts"], false)], ..Default::default() }));
        let refused = ProjectChecks { dismissed: true, ..Default::default() };
        assert!(!refused.is_empty() && !undecided(refused));
        let mut cfg = Config::default();
        cfg.suggestions.disabled.push(crate::suggestions::RULE_CHECKS.into());
        assert!(!ProjectChecks::undecided(&cfg, root));
    }

    #[test]
    fn auto_fix_is_off_in_an_older_config_and_bounded() {
        let read = |json: &str| serde_json::from_str::<ProjectChecks>(json).unwrap();
        let old = read(r#"{"enabled":true,"items":[]}"#);
        assert_eq!((old.auto_fix, old.auto_fix_max), (false, AutoFixMax(2)));
        // Le fichier d'un projet qui n'y touche pas ne change pas.
        assert_eq!(serde_json::to_string(&old).unwrap(), r#"{"enabled":true,"items":[]}"#);
        for (saved, max) in [("0", 1), ("-3", 1), ("1", 1), ("4", 4), ("5", 5), ("6", 5), ("1000", 5), ("2.7", 2)] {
            assert_eq!(read(&format!(r#"{{"autoFixMax":{saved}}}"#)).auto_fix_max, AutoFixMax(max), "{saved}");
        }
    }

    #[test]
    fn auto_fix_setting_alone_is_kept() {
        for checks in [ProjectChecks { auto_fix: true, ..Default::default() }, ProjectChecks { auto_fix_max: AutoFixMax(4), ..Default::default() }] {
            let mut cfg = Config::default();
            cfg.projects.insert("p".into(), crate::config::ProjectPrefs { checks: checks.clone(), ..Default::default() });
            let back: Config = serde_json::from_str(&serde_json::to_string(&cfg).unwrap()).unwrap();
            assert_eq!(back.projects["p"].checks, checks);
        }
        assert!(ProjectChecks::default().is_empty());
    }

    #[test]
    fn turn_without_checks_is_reported() {
        let mut inner = Inner::default();
        let job = inner.stop("s", 7).unwrap();
        let told = inner.unchecked("s", &job, 7, false).unwrap();
        assert_eq!(serde_json::to_value(&told).unwrap(), serde_json::json!({ "sessionId": "s", "at": 7, "changed": false }));
        assert!(inner.unchecked("s", &job, 7, true).unwrap().changed);
        // L'agent a déjà repris : ce tour n'est plus à signaler.
        inner.new_turn("s");
        assert_eq!(inner.unchecked("s", &job, 7, false), None);
    }

    #[test]
    fn a_sent_failure_left_out_is_noticed() {
        let id = |command: &str| (command.to_string(), String::new());
        let selected = [check("npm test", &["*.ts"], true)];
        assert!(!misses(&[], &selected) && !misses(&[id("npm test")], &selected));
        assert!(misses(&[id("npm test"), id("cargo test")], &selected));
    }

    #[test]
    fn missing_command_is_not_a_failure() {
        let tmp = tempfile::tempdir().unwrap();
        let run = |command: &str, dir: &str| run_check(tmp.path(), &Check { command: command.into(), dir: dir.into(), ..Default::default() }, || false);
        assert_eq!(run("programme-introuvable-xyz --test", "").state, CheckState::NotRunnable);
        let failed = run("echo boom&& exit 3", "");
        assert_eq!((failed.state, failed.code), (CheckState::Failed, Some(3)));
        assert!(failed.output.contains("boom"));
        assert_eq!(run("echo ok", "").state, CheckState::Passed);
        assert_eq!(run("echo ok", "absent").state, CheckState::NotRunnable);
        assert_eq!(run("echo ok", "..").state, CheckState::NotRunnable);
        // Script npm absent, ou dont le programme manque (dépendances pas installées).
        assert!(not_runnable("git x", tmp.path(), Some(1), "npm error Missing script: \"nope\"\nnpm error\n"));
        assert!(not_runnable("git x", tmp.path(), Some(1), "> vitest run\n\n'vitest' n'est pas reconnu en tant que commande interne\nou externe"));
        assert!(!not_runnable("git x", tmp.path(), Some(1), "FAIL src/a.test.ts\nTests  1 failed"));
    }

    #[test]
    fn interrupted_files_are_checked_after_the_next_turn() {
        let mut inner = Inner::default();
        let job = inner.stop("s", 1).unwrap();
        assert!(inner.stop("s", 1).is_none(), "même fin de tour signalée deux fois");
        assert_eq!(inner.files_known("s", &job, files(&["a.ts"])), ["a.ts"]);
        inner.new_turn("s");
        assert!(job.cancel.load(Ordering::Relaxed));
        // Tour suivant interrompu avant que ses fichiers soient connus.
        let job = inner.stop("s", 2).unwrap();
        inner.new_turn("s");
        assert!(inner.files_known("s", &job, files(&["b.ts"])).is_empty());
        let job = inner.stop("s", 3).unwrap();
        assert_eq!(inner.files_known("s", &job, files(&["b.ts", "c.ts"])), ["a.ts", "b.ts", "c.ts"]);
        // « Interrompre » : l'utilisateur n'en veut pas, rien n'est repris.
        job.cancel.store(true, Ordering::Relaxed);
        inner.new_turn("s");
        let job = inner.stop("s", 4).unwrap();
        assert!(inner.files_known("s", &job, Vec::new()).is_empty());
    }

    #[test]
    fn failure_stays_until_the_next_checks() {
        let view = |state| TurnChecks { session_id: "s".into(), at: 1, state, results: Vec::new(), missed: false };
        let mut inner = Inner::default();
        inner.views.insert("s".into(), view(RunState::Failed));
        assert!(!inner.new_turn("s"));
        inner.views.insert("s".into(), view(RunState::Passed));
        assert!(inner.new_turn("s"));
        assert!(inner.views.is_empty());
    }

    #[test]
    fn one_conversation_per_folder() {
        let m = TurnChecksManager::default();
        let first = m.try_folder("C:/p").unwrap();
        assert!(m.try_folder("C:/p/").is_none());
        assert!(m.try_folder("C:/q").is_some());
        drop(first);
        assert!(m.try_folder("C:/p").is_some());
    }

    #[test]
    fn summary_of_results() {
        let r = |state| CheckResult { command: String::new(), dir: String::new(), state, code: None, output: String::new() };
        assert_eq!(finish(&mut [r(CheckState::Passed), r(CheckState::Passed)]), RunState::Passed);
        assert_eq!(finish(&mut [r(CheckState::Passed), r(CheckState::Pending)]), RunState::Cancelled);
        assert_eq!(finish(&mut [r(CheckState::NotRunnable), r(CheckState::Passed)]), RunState::Failed);
    }
}

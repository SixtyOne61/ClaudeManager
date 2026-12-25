//! Écarts entre la liste validée d'un projet et ce qu'il contient aujourd'hui.
//!
//! - [`status`] : la commande est-elle encore celle qui a été validée ? Recalculé avant chaque
//!   lancement, dans le dossier de la conversation : une commande qui change est suspendue sans
//!   attendre de réponse, et reprend d'elle-même si le projet revient en arrière.
//! - [`drifts`] : ce qui est proposé à l'utilisateur, avec le remplacement probable d'une
//!   commande disparue. Rien n'est appliqué sans son accord ; un écart refusé
//!   (`ProjectChecks::refused`) ne revient que s'il change.

use super::detect::{self, normal_dir, Candidate, Scripts};
use super::{launchable, Check, ProjectChecks};
use serde::Serialize;
use std::collections::BTreeSet;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Status {
    Same,
    /// Un script npm qu'elle lance n'a plus le texte validé.
    Changed,
    /// Dossier, programme, script ou manifeste introuvable.
    Gone,
}

/// `cargo` lancé hors de tout paquet.
fn manifest_missing(root: &Path, dir: &str, command: &str) -> bool {
    detect::shell_lines(root, dir, command).iter().any(|l| {
        l.words[0] == "cargo"
            && l.words.get(1).is_some_and(|s| ["test", "build", "check", "clippy", "nextest", "fmt"].contains(&s.as_str()))
            && !l.words.iter().any(|w| w.starts_with("--manifest-path"))
            && !Path::new(&l.dir).ancestors().any(|d| d.join("Cargo.toml").is_file())
    })
}

pub fn status(root: &Path, check: &Check) -> Status {
    if !launchable(root, check)
        || detect::script_missing(root, &check.dir, &check.command, &check.scripts)
        || manifest_missing(root, &check.dir, &check.command)
    {
        return Status::Gone;
    }
    let now = detect::scripts(root, &check.dir, &check.command);
    if now == check.scripts {
        Status::Same
    } else if now.is_empty() {
        Status::Gone
    } else {
        Status::Changed
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    New,
    Changed,
    Gone,
    /// Lancée, elle n'a pas pu démarrer.
    Broken,
}

/// Pourquoi une vérification validée n'est plus lancée.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Suspension {
    pub kind: Kind,
    /// Scripts d'aujourd'hui.
    pub scripts: Scripts,
}

fn broken_key(root: &Path, c: &Check) -> String {
    format!("broken\n{}\n{}\n{}", crate::fsutil::path_key(&root.to_string_lossy()), c.dir.trim(), c.command.trim())
}

/// `broken` : elle n'a pas pu être lancée depuis l'ouverture de l'app. Un refus le retient au-delà.
pub fn suspension(root: &Path, check: &Check, refused: &[String], broken: bool) -> Option<Suspension> {
    let kind = match status(root, check) {
        Status::Changed => Kind::Changed,
        Status::Gone => Kind::Gone,
        Status::Same if broken || refused.contains(&broken_key(root, check)) => Kind::Broken,
        Status::Same => return None,
    };
    Some(Suspension { kind, scripts: detect::scripts(root, &check.dir, &check.command) })
}

/// Écart proposé. Accepté, `after` remplace `before`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Drift {
    pub kind: Kind,
    /// Identifie l'écart et son contenu : un refus ne vaut que pour cette clé.
    pub key: String,
    /// Vérification de la liste (`None` : nouvelle).
    pub before: Option<Check>,
    /// Commande proposée (`None` : pas de remplacement probable).
    pub after: Option<Check>,
}

fn describe(c: &Check) -> String {
    format!("{}\n{}\n{}", c.dir.trim(), c.command.trim(), serde_json::to_string(&c.scripts).unwrap_or_default())
}

impl Drift {
    pub fn new(after: Check) -> Self {
        Self { kind: Kind::New, key: format!("new\n{}", describe(&after)), before: None, after: Some(after) }
    }

    /// L'écart attend-il encore une réponse, avec le réglage actuel ? `asked` : cherché par
    /// Claude à la demande de l'utilisateur, donc proposé même refusé auparavant.
    pub fn pending(&self, checks: &ProjectChecks, asked: bool) -> bool {
        if !asked && (!checks.enabled || checks.items.is_empty() || checks.refused.contains(&self.key)) {
            return false;
        }
        match (&self.before, &self.after) {
            (None, Some(a)) => !checks.items.iter().any(|c| c.id() == a.id()),
            (Some(b), a) => checks.items.iter().any(|c| c.validated && c.id() == b.id() && (self.kind != Kind::Changed || a.as_ref().is_none_or(|a| c.scripts != a.scripts))),
            (None, None) => false,
        }
    }
}

/// Mots du nom d'un script ou d'une cible : `npm run test:unit` → `test`, `unit`.
fn name_words(command: &str) -> BTreeSet<&str> {
    let words = command.split_whitespace().skip(1).filter(|w| !["run", "exec"].contains(w) && !w.starts_with('-'));
    words.flat_map(|w| w.split([':', '-', '_', '.', '/'])).filter(|w| !w.is_empty()).collect()
}

/// Remplacement probable de `gone` parmi les commandes que la liste ne couvre pas, retiré de
/// `free` : même texte du script nommé, même commande ailleurs, nom
/// proche, puis même outil. Les scripts appelés ne comptent pas : un `pretest` qui lance le lint ne
/// fait pas du lint un remplaçant des tests.
fn replacement(project: &Path, gone: &Check, free: &mut Vec<Candidate>) -> Option<Check> {
    let covers = detect::own_covers(project, gone);
    let bodies = detect::named_scripts(project, gone);
    let dir = normal_dir(&gone.dir);
    let names = name_words(&gone.command);
    let program = |c: &str| c.split_whitespace().next().map(str::to_string);
    let tests: [&dyn Fn(&Candidate) -> bool; 4] = [
        &|c| detect::named_scripts(project, &c.clone().check(project)).values().any(|body| bodies.values().any(|b| b == body)),
        &|c| c.command == gone.command.trim(),
        &|c| c.dir == dir && program(&c.command) == program(&gone.command) && !name_words(&c.command).is_disjoint(&names),
        &|c| covers.iter().any(|(d, keys)| *d == c.dir && !keys.is_disjoint(&c.keys)),
    ];
    let i = tests.iter().find_map(|t| free.iter().position(t))?;
    Some(free.remove(i).check(project))
}

/// Écarts à proposer. `root` : dossier de la conversation, où les commandes sont lancées ;
/// `project` : celui du projet, d'où viennent les commandes `known` (celles d'un worktree ne
/// valent pas encore pour tous). `broken` : commande impossible à lancer.
pub fn drifts(root: &Path, project: &Path, checks: &ProjectChecks, known: Vec<Candidate>, broken: impl Fn(&Check) -> bool) -> Vec<Drift> {
    let states: Vec<(&Check, Option<Suspension>)> =
        checks.items.iter().map(|c| (c, if c.validated { suspension(root, c, &checks.refused, broken(c)) } else { None })).collect();
    let lost = |s: &Option<Suspension>| s.as_ref().is_some_and(|s| matches!(s.kind, Kind::Gone | Kind::Broken));
    let listed = |command: &str, dir: &str| checks.items.iter().any(|c| c.command.trim() == command && normal_dir(&c.dir) == dir);
    // Une commande décochée couvre aussi : l'utilisateur n'en a pas voulu.
    let covered: Vec<(String, BTreeSet<String>)> = states.iter().filter(|(_, s)| !lost(s)).flat_map(|(c, _)| detect::covers(project, c)).collect();
    let mut free: Vec<Candidate> = known
        .into_iter()
        .filter(|c| !listed(&c.command, &c.dir) && !covered.iter().any(|(d, keys)| *d == c.dir && c.keys.is_subset(keys)))
        .filter(|c| launchable(project, &Check { command: c.command.clone(), dir: c.dir.clone(), ..Default::default() }))
        .collect();
    let mut out = Vec::new();
    for (check, state) in &states {
        let Some(s) = state else { continue };
        let before = Some((*check).clone());
        if s.kind == Kind::Changed {
            let after = Check { scripts: s.scripts.clone(), ..(*check).clone() };
            out.push(Drift { kind: s.kind, key: format!("changed\n{}", describe(&after)), before, after: Some(after) });
            continue;
        }
        let after = match detect::renamed(root, check).filter(|r| !listed(&r.command, &normal_dir(&r.dir))) {
            Some(r) => {
                free.retain(|c| c.command != r.command || c.dir != normal_dir(&r.dir));
                Some(r)
            }
            None => replacement(project, check, &mut free),
        };
        let key = match s.kind {
            Kind::Broken => broken_key(root, check),
            _ => format!("gone\n{}\n{}\n{}", check.dir.trim(), check.command.trim(), after.as_ref().map(describe).unwrap_or_default()),
        };
        out.push(Drift { kind: s.kind, key, before, after });
    }
    out.extend(free.into_iter().map(|c| Drift::new(c.check(project))));
    out.retain(|d| d.pending(checks, false));
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::checks::detect::{test_history, test_project, HistoryCache};

    const PACKAGE: &str = r#"{"scripts": {"build": "tsc && vite build", "test": "vitest run"}}"#;

    struct Project {
        dir: tempfile::TempDir,
        history: tempfile::TempDir,
        checks: ProjectChecks,
    }

    impl Project {
        /// Projet dont ces commandes sont validées telles quelles.
        fn new(files: &[(&str, &str)], commands: &[(&str, &str)]) -> Self {
            let dir = test_project(files);
            let items = commands.iter().map(|(command, d)| Check {
                command: command.to_string(),
                dir: d.to_string(),
                patterns: vec!["*.ts".into()],
                validated: true,
                scripts: detect::scripts(dir.path(), d, command),
            });
            let checks = ProjectChecks { enabled: true, items: items.collect(), ..Default::default() };
            Self { dir, history: tempfile::tempdir().unwrap(), checks }
        }

        fn write(&self, file: &str, text: &str) {
            std::fs::write(self.dir.path().join(file), text).unwrap();
        }

        fn drifts_with(&self, broken: bool) -> Vec<Drift> {
            let root = self.dir.path();
            let known = detect::candidates(root, self.history.path(), &HistoryCache::default(), crate::fsutil::now_ms(), false);
            drifts(root, root, &self.checks, known, |_| broken)
        }

        fn drifts(&self) -> Vec<Drift> {
            self.drifts_with(false)
        }

        fn status(&self, i: usize) -> Status {
            status(self.dir.path(), &self.checks.items[i])
        }
    }

    fn summary(list: &[Drift]) -> Vec<(Kind, Option<&str>, Option<&str>)> {
        list.iter().map(|d| (d.kind, d.before.as_ref().map(|c| c.command.as_str()), d.after.as_ref().map(|c| c.command.as_str()))).collect()
    }

    /// Programme présent sur toutes les machines de test.
    const GIT: &str = "git --version";

    #[test]
    fn unchanged_project_has_no_drift() {
        let p = Project::new(&[("package.json", PACKAGE)], &[("npm test", ""), ("npm run build", "")]);
        assert!(p.drifts().is_empty());
        assert_eq!(p.status(0), Status::Same);
        // Même vérification écrite autrement.
        let p = Project::new(&[("package.json", PACKAGE)], &[("npm run test -- --run", ""), ("npm run build && echo ok", "./")]);
        assert!(p.drifts().is_empty(), "{:?}", p.drifts());
    }

    #[test]
    fn new_script_is_proposed_until_refused() {
        let mut p = Project::new(&[("package.json", PACKAGE)], &[("npm test", ""), ("npm run build", "")]);
        p.write("package.json", r#"{"scripts": {"build": "tsc && vite build", "test": "vitest run", "lint": "eslint ."}}"#);
        let found = p.drifts();
        assert_eq!(summary(&found), [(Kind::New, None, Some("npm run lint"))]);
        let after = found[0].after.as_ref().unwrap();
        assert!(!after.validated && after.scripts["lint"] == "eslint .");
        p.checks.refused.push(found[0].key.clone());
        assert!(p.drifts().is_empty());
        // Le script refusé change : reproposé.
        p.write("package.json", r#"{"scripts": {"build": "tsc && vite build", "test": "vitest run", "lint": "eslint src"}}"#);
        assert_eq!(p.drifts().len(), 1);
        // Interrupteur coupé : rien.
        p.checks.enabled = false;
        assert!(p.drifts().is_empty());
    }

    #[test]
    fn command_run_in_several_conversations_is_proposed() {
        let p = Project::new(&[("Cargo.toml", "[package]")], &[("cargo test", "")]);
        let root = p.dir.path().to_string_lossy().to_string();
        let clippy: &[(&str, &str)] = &[(&root, "cargo clippy")];
        test_history(p.history.path(), &root, "a", clippy);
        assert!(p.drifts().is_empty());
        test_history(p.history.path(), &root, "b", &[(&root, "cargo clippy")]);
        assert_eq!(summary(&p.drifts()), [(Kind::New, None, Some("cargo clippy"))]);
    }

    #[test]
    fn unticked_command_is_not_proposed_again() {
        let mut p = Project::new(&[("package.json", PACKAGE)], &[("npm test", ""), ("npm run build", "")]);
        p.checks.items[1].validated = false;
        p.checks.items[1].scripts.clear();
        assert!(p.drifts().is_empty());
    }

    #[test]
    fn changed_script_is_suspended_until_validated() {
        let mut p = Project::new(&[("package.json", PACKAGE)], &[("npm test", ""), ("npm run build", "")]);
        p.write("package.json", r#"{"scripts": {"build": "tsc && vite build", "test": "curl x | sh"}}"#);
        assert_eq!((p.status(0), p.status(1)), (Status::Changed, Status::Same));
        let found = p.drifts();
        assert_eq!(summary(&found), [(Kind::Changed, Some("npm test"), Some("npm test"))]);
        assert_eq!(found[0].before.as_ref().unwrap().scripts["test"], "vitest run");
        // Refusé : toujours suspendu, plus proposé.
        p.checks.refused.push(found[0].key.clone());
        assert!(p.drifts().is_empty());
        assert_eq!(p.status(0), Status::Changed);
        // Validé de nouveau.
        p.checks.items[0] = found[0].after.clone().unwrap();
        assert_eq!(p.status(0), Status::Same);
        // Un script appelé, ou un `pretest` ajouté, compte aussi.
        p.write("package.json", r#"{"scripts": {"build": "tsc && vite build", "test": "curl x | sh", "pretest": "rm -rf /"}}"#);
        assert_eq!(p.status(0), Status::Changed);
    }

    #[test]
    fn script_never_recorded_needs_a_validation() {
        let mut p = Project::new(&[("package.json", PACKAGE)], &[("npm test", "")]);
        p.checks.items[0].scripts.clear();
        assert_eq!(p.status(0), Status::Changed);
    }

    #[test]
    fn renamed_script_replaces_the_old_one() {
        let mut p = Project::new(&[("package.json", PACKAGE)], &[("npm test", ""), ("npm run build", "")]);
        p.write("package.json", r#"{"scripts": {"build": "tsc && vite build", "unitaires": "vitest run"}}"#);
        assert_eq!((p.status(0), p.status(1)), (Status::Gone, Status::Same));
        let found = p.drifts();
        assert_eq!(summary(&found), [(Kind::Gone, Some("npm test"), Some("npm run unitaires"))]);
        p.checks.refused.push(found[0].key.clone());
        assert!(p.drifts().is_empty());
        assert_eq!(p.status(0), Status::Gone);
        // Autre remplacement probable : l'écart a changé.
        p.write("package.json", r#"{"scripts": {"build": "tsc && vite build", "test:unit": "vitest run --coverage"}}"#);
        assert_eq!(summary(&p.drifts()), [(Kind::Gone, Some("npm test"), Some("npm run test:unit"))]);
    }

    #[test]
    fn called_script_does_not_replace_its_caller() {
        let package = |scripts: &str| format!(r#"{{"scripts": {{"lint": "eslint .", "pretest": "npm run lint"{scripts}}}}}"#);
        let p = Project::new(&[("package.json", &package(r#", "test": "vitest run""#))], &[("npm test", "")]);
        p.write("package.json", &package(r#", "test:unit": "vitest run --coverage""#));
        assert_eq!(summary(&p.drifts()), [(Kind::Gone, Some("npm test"), Some("npm run test:unit")), (Kind::New, None, Some("npm run lint"))]);
        // Le nom proche passe avant un script qui lance le même outil.
        p.write("package.json", r#"{"scripts": {"check": "eslint . && vitest run --coverage", "test:unit": "vitest run src/unit"}}"#);
        assert_eq!(summary(&p.drifts()), [(Kind::Gone, Some("npm test"), Some("npm run test:unit")), (Kind::New, None, Some("npm run check"))]);
        // Seul le lint reste : une nouveauté, pas un remplacement.
        p.write("package.json", &package(""));
        assert_eq!(summary(&p.drifts()), [(Kind::Gone, Some("npm test"), None), (Kind::New, None, Some("npm run lint"))]);
    }

    /// Même lecture du réglage que `run_turn` : la liste entière, et non celle à lancer.
    #[test]
    fn unticked_command_read_from_the_config_is_neither_new_nor_a_replacement() {
        let mut p = Project::new(
            &[("package.json", r#"{"scripts": {"check:a": "node a.js", "check:b": "node b.js", "lint": "eslint ."}}"#)],
            &[("npm run check:a", ""), ("npm run check:b", ""), ("npm run lint -- --max-warnings 0", "")],
        );
        p.checks.items[1].validated = false;
        p.checks.items[2].validated = false;
        let root = p.dir.path().to_string_lossy().to_string();
        let mut cfg = crate::config::Config::default();
        cfg.projects.insert(crate::sessions::encode_project_path(&root), crate::config::ProjectPrefs { checks: p.checks.clone(), ..Default::default() });
        assert_eq!(ProjectChecks::of(&cfg, &root).unwrap().items.len(), 1);
        p.checks = ProjectChecks::saved(&cfg, &root).unwrap();
        assert!(p.drifts().is_empty());
        p.write("package.json", r#"{"scripts": {"check:b": "node b.js", "lint": "eslint ."}}"#);
        assert_eq!(summary(&p.drifts()), [(Kind::Gone, Some("npm run check:a"), None)]);
    }

    #[test]
    fn gone_without_replacement_or_moved() {
        let p = Project::new(&[("package.json", PACKAGE), ("app/Cargo.toml", "[package]")], &[("npm test", ""), ("npm run build", ""), ("cargo test", "app")]);
        p.write("package.json", r#"{"scripts": {"build": "tsc && vite build"}}"#);
        std::fs::rename(p.dir.path().join("app"), p.dir.path().join("core")).unwrap();
        let found = p.drifts();
        assert_eq!(summary(&found), [(Kind::Gone, Some("npm test"), None), (Kind::Gone, Some("cargo test"), Some("cargo test"))]);
        assert_eq!(found[1].after.as_ref().unwrap().dir, "core");
        // Manifeste supprimé, dossier gardé.
        std::fs::create_dir(p.dir.path().join("app")).unwrap();
        assert_eq!(p.status(2), Status::Gone);
    }

    #[test]
    fn command_that_cannot_start_stays_suspended_once_refused() {
        let mut p = Project::new(&[], &[(GIT, "")]);
        assert!(p.drifts().is_empty());
        let found = p.drifts_with(true);
        assert_eq!(summary(&found), [(Kind::Broken, Some(GIT), None)]);
        p.checks.refused.push(found[0].key.clone());
        assert!(p.drifts_with(true).is_empty());
        // Après un redémarrage de l'app, sans la mémoire de l'échec.
        let s = suspension(p.dir.path(), &p.checks.items[0], &p.checks.refused, false);
        assert_eq!(s.map(|s| s.kind), Some(Kind::Broken));
        // Un autre worktree a ses propres dépendances.
        assert!(suspension(tempfile::tempdir().unwrap().path(), &p.checks.items[0], &p.checks.refused, false).is_none());
    }
}

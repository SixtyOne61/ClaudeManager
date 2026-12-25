//! Texte des scripts de `package.json` qu'une commande lance, avec leurs `pre…` / `post…` et les
//! scripts qu'ils appellent. Il est retenu à la validation : la même commande tapée peut lancer
//! tout autre chose le lendemain. Dans le doute, un script de trop est retenu.

use super::command::{lines, script_ref, Line};
use super::files::{nearest, project_dirs, Package};
use std::collections::BTreeMap;
use std::path::Path;

/// Nom → texte. Un script d'un autre `package.json` que celui de la commande est précédé de son
/// dossier (`front/test`).
pub type Scripts = BTreeMap<String, String>;

/// Dossier tel qu'il est comparé : séparateurs `/`, sans `./` ni barre finale.
pub fn normal_dir(dir: &str) -> String {
    let dir = dir.trim().replace('\\', "/");
    let parts: Vec<&str> = dir.split('/').filter(|p| !p.is_empty() && *p != ".").collect();
    parts.join("/")
}

/// Chemin complet de `dir` (relatif à `root`), séparateurs `/`.
fn full(root: &Path, dir: &str) -> String {
    let root = root.to_string_lossy().replace('\\', "/");
    let root = root.trim_end_matches('/');
    let dir = normal_dir(dir);
    if dir.is_empty() { root.to_string() } else { format!("{root}/{dir}") }
}

/// `dir` complet, relatif à `root`. `None` : ailleurs.
pub fn relative(root: &Path, dir: &str) -> Option<String> {
    let root = full(root, "");
    if crate::fsutil::same_path(dir, &root) {
        return Some(String::new());
    }
    crate::vcs::strip_dir_prefix(dir, &root).map(|d| d.trim_end_matches('/').to_string())
}

/// Commandes simples de `text` lancé dans `dir`. Une ligne illisible est coupée aux espaces.
pub fn shell_lines(root: &Path, dir: &str, text: &str) -> Vec<Line> {
    let cwd = full(root, dir);
    let found = lines(text, &cwd, false);
    if found.is_empty() && !text.trim().is_empty() {
        return vec![Line { words: text.split_whitespace().map(str::to_string).collect(), dir: cwd }];
    }
    found
}

/// Mots d'une commande, y compris ceux d'un argument entre guillemets (`concurrently "npm test"`).
fn flat(line: &Line) -> Vec<&str> {
    line.words.iter().flat_map(|w| w.split_whitespace()).map(|w| w.trim_matches(['"', '\''])).collect()
}

const MANAGERS: [&str; 4] = ["npm", "pnpm", "yarn", "bun"];

fn runs_scripts(words: &[&str]) -> bool {
    words.iter().any(|w| {
        let program = w.rsplit('/').next().unwrap_or(w).to_lowercase();
        let program = program.trim_end_matches(".cmd");
        MANAGERS.contains(&program)
            || ["run-s", "run-p", "npm-run-all", "npm-run-all2", "concurrently"].contains(&program)
            || MANAGERS.iter().any(|m| program.strip_prefix(m).is_some_and(|r| r.starts_with(':')))
    })
}

/// La commande vise un autre paquet que celui de son dossier.
fn elsewhere(words: &[&str]) -> bool {
    const FLAGS: [&str; 15] = [
        "--prefix", "-C", "--dir", "--cwd", "-w", "--workspace", "--workspaces", "-ws", "--filter", "-F", "-r", "--recursive", "workspace", "workspaces", "foreach",
    ];
    words.iter().any(|w| FLAGS.iter().any(|f| w.strip_prefix(f).is_some_and(|r| r.is_empty() || r.starts_with('='))))
}

fn calls(words: &[&str], name: &str) -> bool {
    words.iter().any(|w| {
        // `npm:lint` et `npm:lint:*` (concurrently), `lint:*` (npm-run-all).
        let w = MANAGERS.iter().find_map(|m| w.strip_prefix(m)?.strip_prefix(':')).unwrap_or(w);
        w == name || (name == "test" && ["t", "tst"].contains(&w)) || w.split_once('*').is_some_and(|(start, _)| name.starts_with(start))
    })
}

struct Walk<'a> {
    root: &'a Path,
    /// Dossier du `package.json` de la commande.
    base: String,
    out: Scripts,
}

impl Walk<'_> {
    fn visit(&mut self, dir: &str, text: &str) {
        for line in shell_lines(self.root, dir, text) {
            let words = flat(&line);
            let Some(at) = relative(self.root, &line.dir).filter(|_| runs_scripts(&words)) else { continue };
            let dirs = if elsewhere(&words) { project_dirs(self.root) } else { nearest(self.root, &at, "package.json").map(str::to_string).into_iter().collect() };
            for d in dirs {
                let Some(package) = Package::read(&self.root.join(&d)) else { continue };
                for name in package.scripts.keys().filter(|n| calls(&words, n)) {
                    for n in [format!("pre{name}"), name.clone(), format!("post{name}")] {
                        let Some(body) = package.scripts.get(&n) else { continue };
                        let key = if d == self.base { n } else { format!("{}/{n}", if d.is_empty() { "." } else { &d }) };
                        if self.out.insert(key, body.clone()).is_none() {
                            self.visit(&d, body);
                        }
                    }
                }
            }
        }
    }
}

/// Scripts que lance `command` dans `dir`, tels qu'ils sont aujourd'hui.
pub fn scripts(root: &Path, dir: &str, command: &str) -> Scripts {
    let dir = &normal_dir(dir);
    let base = nearest(root, dir, "package.json").unwrap_or("").to_string();
    let mut walk = Walk { root, base, out: Scripts::new() };
    walk.visit(dir, command);
    walk.out
}

/// La commande nomme-t-elle un script absent de `package.json` ? Faux dans le doute. `before` :
/// scripts retenus ; hors npm, un nom inconnu peut être un outil et non un script.
pub fn script_missing(root: &Path, dir: &str, command: &str, before: &Scripts) -> bool {
    shell_lines(root, dir, command).iter().any(|line| {
        let words: Vec<&str> = line.words.iter().map(String::as_str).filter(|w| !["-s", "--silent"].contains(w)).collect();
        let Some((pm, name, _)) = script_ref(&words, |n| before.contains_key(n)) else { return false };
        if words.iter().take_while(|w| **w != "--").any(|w| w.starts_with('-')) || (pm != "npm" && !before.contains_key(name)) {
            return false;
        }
        let Some(at) = relative(root, &line.dir) else { return false };
        nearest(root, &at, "package.json").and_then(|d| Package::read(&root.join(d))).is_some_and(|p| !p.scripts.contains_key(name))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::checks::detect::test_project as project;

    fn names(package: &str, command: &str) -> Vec<String> {
        scripts(project(&[("package.json", package), ("front/package.json", r#"{"scripts": {"test": "jest"}}"#)]).path(), "", command).into_keys().collect()
    }

    #[test]
    fn keeps_called_and_hook_scripts() {
        let p = r#"{"scripts": {"pretest": "npm run lint", "test": "vitest run", "lint": "run-p lint:*", "lint:a": "eslint .", "lint:b": "tsc", "autre": "x", "tout": "concurrently \"npm run autre\" npm:test", "boucle": "npm run boucle"}}"#;
        assert_eq!(names(p, "npm test"), ["lint", "lint:a", "lint:b", "pretest", "test"]);
        assert_eq!(names(p, "npm t -- --run"), names(p, "npm test"));
        assert_eq!(names(p, "cross-env CI=1 npm run -s autre"), ["autre"]);
        assert!(names(p, "npm run tout").contains(&"autre".to_string()) && names(p, "npm run tout").contains(&"test".to_string()));
        assert_eq!(names(p, "npm run boucle"), ["boucle"]);
        assert_eq!(names(p, "cd front && npm test"), ["front/test"]);
        assert!(names(p, "npm --prefix front test").contains(&"front/test".to_string()));
        assert!(names(p, "cargo test").is_empty() && names(p, "npx vitest run").is_empty() && names("illisible", "npm test").is_empty());
    }

    #[test]
    fn missing_script_only_when_certain() {
        let tmp = project(&[("package.json", r#"{"scripts": {"test": "x"}}"#)]);
        let missing = |command: &str| script_missing(tmp.path(), "", command, &Scripts::new());
        assert!(missing("npm run absent") && missing("npm test && npm run absent"));
        assert!(!missing("npm test") && !missing("npm run absent -w autre") && !missing("npm run --if-present absent"));
        // `yarn run eslint` lance un outil.
        assert!(!missing("yarn run eslint") && !missing("cargo test"));
        assert!(script_missing(tmp.path(), "", "yarn lint", &Scripts::from([("lint".into(), "eslint".into())])));
    }
}

//! Vérifications que déclarent les fichiers du projet : `package.json`, `Cargo.toml`,
//! `pyproject.toml`, `go.mod`, `Makefile`. Le corps d'un script ou d'une recette est relu : il ne
//! doit rien publier, supprimer, installer, ni rester en marche.

use super::command::{body_keys, is_check_name, keys, lines, script_command, script_ref, Cmd, Kind};
use super::Candidate;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

/// Sous-dossiers explorés sous la racine.
const MAX_DEPTH: usize = 2;
/// Dossiers visités au plus.
const MAX_DIRS: usize = 400;
/// Un manifeste plus gros n'est pas lu.
const MAX_FILE: u64 = 1024 * 1024;
const SKIPPED: [&str; 16] = [
    "node_modules", "target", "dist", "build", "out", "vendor", "third_party", "venv", "env", "__pycache__", "coverage", "bin", "obj", "fixtures", "examples", "testdata",
];

fn read(path: &Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    (meta.is_file() && meta.len() <= MAX_FILE).then(|| std::fs::read_to_string(path).ok()).flatten()
}

/// Lanceurs qui surveillent les fichiers sans qu'on le demande : `react-scripts test` sans `CI` ni
/// `--watchAll=false`, `ng test` sans `--watch=false`. `body` : en minuscules.
fn watches_by_default(body: &str) -> bool {
    let ci = body.split(|c: char| c.is_whitespace() || "&|;\"'".contains(c)).any(|w| ["ci=true", "ci=1"].contains(&w));
    body.split(['&', '|', ';', '\n']).any(|command| {
        let words: Vec<&str> = command.split_whitespace().collect();
        let tests = |tool: &str| words.windows(2).any(|w| w == [tool, "test"]);
        (tests("react-scripts") && !ci && !words.contains(&"--watchall=false")) || (tests("ng") && !words.iter().any(|w| ["--watch=false", "--no-watch"].contains(w)))
    })
}

/// Ce script ou cette recette peut-il tourner seul à chaque fin de tour ? Refusé dans le doute.
pub fn is_safe(body: &str) -> bool {
    const NO: [&str; 45] = [
        "dev", "watch", "watchall", "serve", "server", "start", "preview", "nodemon", "publish", "deploy", "release", "upload", "push", "commit", "git", "svn", "p4", "gh", "rm",
        "rmdir", "del", "rimraf", "remove", "unlink", "clean", "prune", "install", "uninstall", "upgrade", "update", "add", "fix", "write", "docker", "curl", "wget", "ssh", "scp",
        "rsync", "aws", "gcloud", "kubectl", "terraform", "sudo", "open",
    ];
    let body = body.to_lowercase();
    // Une surveillance coupée explicitement n'est pas une surveillance.
    let raw: Vec<&str> = body.split_whitespace().filter(|w| !["--watch=false", "--watchall=false", "--no-watch"].contains(w)).collect();
    !watches_by_default(&body)
        && !raw.iter().flat_map(|w| w.split(|c: char| !c.is_ascii_alphanumeric())).any(|w| NO.contains(&w))
        && !raw.iter().any(|w| ["-w", "-u", "--ui"].contains(w))
        && !raw.windows(2).any(|w| ["npm", "pnpm", "bun", "yarn"].contains(&w[0]) && ["ci", "i", "link", "version"].contains(&w[1]))
        // Script que `npm init` écrit par défaut.
        && !body.contains("no test specified")
}

pub struct Package {
    pub scripts: BTreeMap<String, String>,
    deps: BTreeSet<String>,
    workspaces: bool,
}

impl Package {
    /// Scripts retenus à la validation d'une commande.
    pub fn retained(scripts: &BTreeMap<String, String>) -> Self {
        Self { scripts: scripts.clone(), deps: BTreeSet::new(), workspaces: false }
    }

    pub fn read(dir: &Path) -> Option<Self> {
        let v: Value = serde_json::from_str(read(&dir.join("package.json"))?.trim_start_matches('\u{feff}')).ok()?;
        let entries = |k: &str| v[k].as_object().into_iter().flatten();
        Some(Self {
            scripts: entries("scripts").filter_map(|(k, b)| Some((k.clone(), b.as_str()?.to_string()))).collect(),
            deps: ["dependencies", "devDependencies"].iter().flat_map(|k| entries(k)).map(|(k, _)| k.clone()).collect(),
            workspaces: v.get("workspaces").is_some() || dir.join("pnpm-workspace.yaml").is_file(),
        })
    }

    /// Ce que vérifie un script, avec ceux qu'il lance. `None` : absent, ou pas sûr.
    pub fn script_keys(&self, name: &str, depth: usize) -> Option<BTreeSet<String>> {
        if depth > 5 {
            return None;
        }
        let mut out = BTreeSet::new();
        // npm lance aussi `pretest` et `posttest`.
        for hook in [format!("pre{name}"), format!("post{name}")] {
            if self.scripts.contains_key(&hook) {
                out.extend(self.script_keys(&hook, depth + 1)?);
            }
        }
        let body = self.scripts.get(name).filter(|b| !b.trim().is_empty() && is_safe(b))?;
        for line in lines(body, "", false) {
            let words: Vec<&str> = line.words.iter().map(String::as_str).filter(|w| !["-s", "--silent"].contains(w)).collect();
            if let Some((_, called, _)) = script_ref(&words, |n| self.scripts.contains_key(n)) {
                out.extend(self.script_keys(called, depth + 1)?);
            } else if ["run-s", "run-p", "npm-run-all", "npm-run-all2"].contains(words.first()?) {
                for called in words[1..].iter().filter(|w| !w.starts_with('-')) {
                    out.extend(self.script_keys(called, depth + 1)?);
                }
            } else {
                out.extend(body_keys(&line.words));
            }
        }
        (!out.is_empty()).then_some(out)
    }
}

/// Nom de script qui se tape sans guillemets.
pub fn is_plain(name: &str) -> bool {
    name.chars().all(|c| c.is_ascii_alphanumeric() || "_-.:/".contains(c))
}

/// Gestionnaire de paquets, d'après le fichier de verrouillage le plus proche.
fn package_manager(root: &Path, dir: &str) -> &'static str {
    const LOCKS: [(&str, &str); 5] = [("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn"), ("bun.lock", "bun"), ("bun.lockb", "bun"), ("package-lock.json", "npm")];
    ancestors(dir).find_map(|d| LOCKS.iter().find(|(f, _)| root.join(d).join(f).is_file())).map_or("npm", |(_, pm)| pm)
}

/// `a/b`, `a`, puis la racine (vide).
fn ancestors(dir: &str) -> impl Iterator<Item = &str> {
    std::iter::successors(Some(dir), |d| (!d.is_empty()).then(|| d.rsplit_once('/').map_or("", |(p, _)| p)))
}

/// Dossier le plus proche de `dir`, en remontant jusqu'à la racine, qui contient `file`.
pub fn nearest<'a>(root: &Path, dir: &'a str, file: &str) -> Option<&'a str> {
    ancestors(dir).find(|d| root.join(d).join(file).is_file())
}

/// Recette d'une cible, dépendances comprises : ce qu'elle vérifie. `None` : absente, ou pas sûre.
fn make_keys(makefile: &str, target: &str, depth: usize) -> Option<BTreeSet<String>> {
    if depth > 5 {
        return None;
    }
    let mut it = makefile.lines();
    let deps = it.find_map(|l| l.strip_prefix(target)?.trim_start().strip_prefix(':').filter(|r| !r.starts_with(['=', ':'])))?;
    let recipe: Vec<&str> = it.take_while(|l| l.starts_with('\t') || l.trim().is_empty()).map(|l| l.trim().trim_start_matches(['@', '-'])).collect();
    let recipe = recipe.join("\n");
    if !is_safe(&recipe) || deps.contains(['$', ';']) {
        return None;
    }
    let mut out: BTreeSet<String> = lines(&recipe, "", false).iter().flat_map(|l| body_keys(&l.words)).collect();
    for dep in deps.split('#').next()?.split_whitespace() {
        out.extend(make_keys(makefile, dep, depth + 1)?);
    }
    (!out.is_empty()).then_some(out)
}

fn makefile(dir: &Path) -> Option<String> {
    ["Makefile", "makefile", "GNUmakefile"].iter().find_map(|f| read(&dir.join(f)))
}

/// Motifs de fichiers d'une commande lancée dans `dir`.
fn patterns(root: &Path, dir: &str, kind: &Kind) -> Vec<String> {
    let base: &[&str] = match kind {
        Kind::Script(_) | Kind::Node(_) => {
            let ts = ancestors(dir).any(|d| {
                let d = root.join(d);
                d.join("tsconfig.json").is_file() || Package::read(&d).is_some_and(|p| p.deps.contains("typescript"))
            });
            if ts { &["*.ts", "*.tsx"] } else { &["*.js", "*.jsx", "*.mjs", "*.cjs"] }
        }
        Kind::Cargo => &["*.rs", "Cargo.toml"],
        Kind::Go => &["*.go", "go.mod"],
        Kind::Python => &["*.py"],
        Kind::Make(_) => &["*.c", "*.h", "*.cc", "*.cpp", "*.hpp", "*.rs", "*.go", "*.py", "*.ts", "*.tsx", "*.js"],
    };
    // Dans les réglages, les motifs sont séparés par des espaces ou des virgules.
    let scoped = !dir.is_empty() && !dir.contains(|c: char| c.is_whitespace() || ",;*?".contains(c));
    base.iter().map(|p| if scoped { format!("{dir}/**/{p}") } else { p.to_string() }).collect()
}

/// Rattache une commande déjà lancée dans `dir` (relatif à la racine) à ce que le projet déclare
/// aujourd'hui. `None` : script disparu ou pas sûr, outil absent du projet, dossier supprimé.
pub fn confirm(root: &Path, dir: &str, cmd: &Cmd) -> Option<Candidate> {
    let mut keys = cmd.keys.clone();
    let dir = match &cmd.kind {
        Kind::Script(name) => {
            let d = nearest(root, dir, "package.json")?;
            keys = Package::read(&root.join(d))?.script_keys(name, 0)?;
            d
        }
        // Absent du projet, `npx` le téléchargerait.
        Kind::Node(package) => {
            let d = nearest(root, dir, "package.json")?;
            ancestors(d).any(|a| Package::read(&root.join(a)).is_some_and(|p| p.deps.contains(*package))).then_some(d)?
        }
        Kind::Cargo => nearest(root, dir, "Cargo.toml")?,
        Kind::Go => nearest(root, dir, "go.mod")?,
        Kind::Python => root.join(dir).is_dir().then_some(dir)?,
        Kind::Make(target) => {
            keys = make_keys(&makefile(&root.join(dir))?, target, 0)?;
            dir
        }
    };
    Some(Candidate { command: cmd.command.clone(), dir: dir.into(), patterns: patterns(root, dir, &cmd.kind), keys })
}

/// Racine puis sous-dossiers proches, relatifs, dans l'ordre alphabétique à chaque niveau.
pub fn project_dirs(root: &Path) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut level = vec![String::new()];
    for _ in 0..MAX_DEPTH {
        let mut next = Vec::new();
        for d in &level {
            let entries = std::fs::read_dir(root.join(d)).into_iter().flatten().flatten();
            // Un lien symbolique n'est pas un dossier pour `file_type` : jamais suivi.
            let names = entries.filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).filter_map(|e| e.file_name().into_string().ok());
            let kept = names.filter(|n| !n.starts_with('.') && !SKIPPED.contains(&n.to_lowercase().as_str()));
            next.extend(kept.map(|n| if d.is_empty() { n } else { format!("{d}/{n}") }));
        }
        next.sort();
        next.truncate(MAX_DIRS.saturating_sub(out.len()));
        out.extend(next.iter().cloned());
        level = next;
    }
    out
}

/// `pytest` cité comme dépendance ou configuré.
fn declares_pytest(pyproject: &str) -> bool {
    pyproject.lines().map(str::trim).filter(|l| !l.starts_with('#')).any(|l| {
        l.starts_with("[tool.pytest")
            || l.match_indices("pytest").any(|(i, m)| {
                let after = l[i + m.len()..].chars().next();
                (i == 0 || l[..i].ends_with(['"', '\''])) && after.is_none_or(|c| !c.is_ascii_alphanumeric() && !"-_.".contains(c))
            })
    })
}

fn in_dir(root: &Path, dir: &str, covered: &mut Covered) -> Vec<Candidate> {
    let path = root.join(dir);
    let mut out = Vec::new();
    let mut add = |command: String, kind: Kind, keys: BTreeSet<String>| {
        out.push(Candidate { command, dir: dir.into(), patterns: patterns(root, dir, &kind), keys });
    };
    let inside = |list: &[String]| list.iter().any(|p| p.is_empty() || dir.strip_prefix(p.as_str()).is_some_and(|r| r.starts_with('/')));
    if let Some(p) = Package::read(&path).filter(|_| !inside(&covered.node)) {
        let pm = package_manager(root, dir);
        let kept: Vec<(&String, BTreeSet<String>)> =
            p.scripts.keys().filter(|n| is_check_name(n) && is_plain(n)).filter_map(|n| Some((n, p.script_keys(n, 0)?))).collect();
        for (name, keys) in &kept {
            // `test:unit` est une partie de `test`, si `test` est lui-même proposable.
            if !kept.iter().any(|(n, _)| name.strip_prefix(n.as_str()).is_some_and(|r| r.starts_with(':'))) {
                add(script_command(pm, name), Kind::Script(name.to_string()), keys.clone());
            }
        }
        // Les scripts de la racine valent pour ses paquets.
        if p.workspaces && !kept.is_empty() {
            covered.node.push(dir.into());
        }
    }
    if let Some(text) = read(&path.join("Cargo.toml")).filter(|_| !inside(&covered.cargo)) {
        let has = |section: &str| text.lines().any(|l| l.trim() == section);
        if has("[package]") || has("[workspace]") {
            add("cargo test".into(), Kind::Cargo, keys(&["cargo check", "cargo test"]));
        }
        if has("[workspace]") {
            covered.cargo.push(dir.into());
        }
    }
    if read(&path.join("pyproject.toml")).is_some_and(|t| declares_pytest(&t)) {
        // `--no-sync` : uv n'installe rien.
        let command = if path.join("uv.lock").is_file() {
            "uv run --no-sync pytest"
        } else if path.join("poetry.lock").is_file() {
            "poetry run pytest"
        } else {
            "pytest"
        };
        add(command.into(), Kind::Python, keys(&["pytest"]));
    }
    if path.join("go.mod").is_file() {
        add("go test ./...".into(), Kind::Go, keys(&["go build", "go test"]));
    }
    if let Some(text) = makefile(&path) {
        for target in ["test", "check", "lint"] {
            if let Some(keys) = make_keys(&text, target, 0) {
                add(format!("make {target}"), Kind::Make(target.into()), keys);
            }
        }
    }
    out
}

/// Dossiers dont les commandes valent aussi pour leurs sous-dossiers (workspaces).
#[derive(Default)]
struct Covered {
    node: Vec<String>,
    cargo: Vec<String>,
}

pub fn declared(root: &Path) -> Vec<Candidate> {
    let mut covered = Covered::default();
    project_dirs(root).iter().flat_map(|d| in_dir(root, d, &mut covered)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::checks::detect::test_project as project;

    fn commands(files: &[(&str, &str)]) -> Vec<(String, String)> {
        declared(project(files).path()).into_iter().map(|c| (c.command, c.dir)).collect()
    }

    fn pairs(list: &[(&str, &str)]) -> Vec<(String, String)> {
        list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect()
    }

    #[test]
    fn npm_scripts_with_their_package_manager() {
        let pkg = r#"{"scripts": {"dev": "vite", "build": "tsc && vite build", "test": "vitest run", "test:unit": "vitest run src/unit", "test:watch": "vitest",
            "lint": "eslint .", "lint:fix": "eslint . --fix", "i18n:check": "node i18n.mjs", "knip": "knip", "typecheck": "tsc --noEmit", "preview": "vite preview"}}"#;
        let names = ["build", "i18n:check", "knip", "lint", "test", "typecheck"];
        for (lock, pm) in [("package-lock.json", "npm"), ("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn"), ("bun.lock", "bun")] {
            let want: Vec<_> = names.iter().map(|n| (script_command(pm, n), String::new())).collect();
            assert_eq!(commands(&[("package.json", pkg), (lock, "")]), want);
        }
        assert_eq!(script_command("npm", "test"), "npm test");
        assert_eq!(script_command("bun", "test"), "bun run test");
    }

    #[test]
    fn unsafe_scripts_are_left_out() {
        let pkg = r#"{"scripts": {"test": "echo \"Error: no test specified\" && exit 1", "build": "rimraf dist && tsc", "lint": "eslint . --fix", "check": "npm run gen && tsc",
            "gen": "npm install x", "verify": "vitest --watch", "typecheck": "tsc -w", "knip": "knip", "postknip": "npm publish", "types": "npm run absent", "validate": "npm ci", "tests": "-s"}}"#;
        assert!(commands(&[("package.json", pkg)]).is_empty());
        assert!(commands(&[("package.json", "{pas du json")]).is_empty());
        // Lanceurs qui surveillent les fichiers par défaut.
        let test = |body: &str| commands(&[("package.json", &serde_json::json!({"scripts": {"test": body}}).to_string())]);
        for body in ["react-scripts test", "react-scripts test --watch=false", "react-scripts test --watchAll", "ng test", "ng test app", "CI=true ng test", "ng test --watch", "ng lint --no-watch && ng test"] {
            assert!(test(body).is_empty(), "{body}");
        }
        for body in ["react-scripts test --watchAll=false", "cross-env CI=true react-scripts test", "ng test --watch=false", "ng test app --no-watch", "vitest --watch=false"] {
            assert_eq!(test(body), pairs(&[("npm test", "")]), "{body}");
        }
    }

    #[test]
    fn a_partial_script_replaces_a_refused_one() {
        let of = |test: &str| commands(&[("package.json", &serde_json::json!({"scripts": {"test": test, "test:ci": "vitest run"}}).to_string())]);
        assert_eq!(of("vitest --watch"), pairs(&[("npm run test:ci", "")]));
        assert_eq!(of("vitest run"), pairs(&[("npm test", "")]));
    }

    #[test]
    fn cargo_go_python_and_make() {
        assert_eq!(commands(&[("src-tauri/Cargo.toml", "[package]\nname = \"x\"")]), pairs(&[("cargo test", "src-tauri")]));
        assert_eq!(commands(&[("Cargo.toml", "[workspace]\nmembers = [\"a\"]"), ("a/Cargo.toml", "[package]")]), pairs(&[("cargo test", "")]));
        assert_eq!(commands(&[("go.mod", "module x")]), pairs(&[("go test ./...", "")]));
        assert!(commands(&[("pyproject.toml", "[project]\nname = \"x\"\ndependencies = [\"pytest-cov\"]\n# \"pytest\"")]).is_empty());
        assert_eq!(commands(&[("pyproject.toml", "[tool.pytest.ini_options]")]), pairs(&[("pytest", "")]));
        assert_eq!(commands(&[("pyproject.toml", "dev = [\"pytest>=8\"]"), ("uv.lock", "")]), pairs(&[("uv run --no-sync pytest", "")]));
        assert_eq!(commands(&[("pyproject.toml", "pytest = \"^8\""), ("poetry.lock", "")]), pairs(&[("poetry run pytest", "")]));
        let make = "test: build\n\t@go test ./...\n\nbuild:\n\tgo build ./...\n\ncheck:\n\trm -rf x\n\nlint: absent\n\truff check .\n";
        assert_eq!(commands(&[("Makefile", make)]), pairs(&[("make test", "")]));
    }

    #[test]
    fn nearby_folders_only() {
        let pkg = r#"{"scripts": {"test": "vitest run"}}"#;
        let found = commands(&[("a/package.json", pkg), ("a/b/package.json", pkg), ("a/b/c/package.json", pkg), ("node_modules/x/package.json", pkg), ("target/package.json", pkg), (".x/package.json", pkg)]);
        assert_eq!(found, pairs(&[("npm test", "a"), ("npm test", "a/b")]));
        // Workspace : les scripts de la racine suffisent.
        let root = r#"{"workspaces": ["a"], "scripts": {"test": "vitest run"}}"#;
        assert_eq!(commands(&[("package.json", root), ("a/package.json", pkg)]), pairs(&[("npm test", "")]));
    }

    #[test]
    fn patterns_follow_the_project_type() {
        let pkg = r#"{"scripts": {"test": "vitest run"}}"#;
        let of = |files: &[(&str, &str)]| declared(project(files).path())[0].patterns.clone();
        assert_eq!(of(&[("package.json", pkg), ("tsconfig.json", "{}")]), ["*.ts", "*.tsx"]);
        assert_eq!(of(&[("package.json", pkg)])[0], "*.js");
        assert_eq!(of(&[("Cargo.toml", "[package]")]), ["*.rs", "Cargo.toml"]);
        assert_eq!(of(&[("src-tauri/Cargo.toml", "[package]")]), ["src-tauri/**/*.rs", "src-tauri/**/Cargo.toml"]);
        assert_eq!(of(&[("mon app/Cargo.toml", "[package]")]), ["*.rs", "Cargo.toml"]);
    }
}

//! Tri des fichiers d'un diff, commun aux Changements (.scratch/changements/spec.md, « Relecture
//! guidée ») et à la fenêtre de review ([`for_review`]) : ce qui se lit en premier, et ce qui se
//! replie d'office. Règles fixes, sans modèle. Dans le doute, un fichier est du code et reste déplié.

use crate::changes_read::{fingerprint, Marks};
use crate::vcs::{diff, git, FileDiff, Repo, Status};
use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;

/// Dans l'ordre de lecture.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Kind {
    Code,
    Test,
    DocsOrConfig,
}

/// Pourquoi un fichier est replié d'office.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Fold {
    Lock,
    Generated,
    /// Seuls des blancs ont changé.
    Whitespace,
}

/// Ce qu'on sait d'un fichier changé.
pub struct Facts<'a> {
    /// Chemin dans son dépôt.
    pub path: &'a str,
    /// Début de son contenu (de l'ancien, s'il est supprimé). Vide s'il est inconnu.
    pub head: &'a str,
    /// `linguist-generated` de `.gitattributes`, s'il y est réglé. `Some(false)` : à relire, même si
    /// son nom ou son contenu dit le contraire.
    pub generated: Option<bool>,
    pub whitespace_only: bool,
}

pub fn triage(f: &Facts) -> (Kind, Option<Fold>) {
    let lock = is_lock(f.path);
    let kind = if lock { Kind::DocsOrConfig } else { kind(f.path) };
    let fold = match f.generated {
        Some(false) => None,
        _ if lock => Some(Fold::Lock),
        Some(true) => Some(Fold::Generated),
        None => has_marker(f.head).then_some(Fold::Generated),
    };
    (kind, fold.or(f.whitespace_only.then_some(Fold::Whitespace)))
}

/// Dans l'ordre de lecture : code, tests, documentation et configuration, puis alphabétique.
pub fn in_reading_order<T>(mut files: Vec<(Kind, T)>, path: impl Fn(&T) -> &str) -> Vec<T> {
    files.sort_by_cached_key(|(kind, f)| (*kind, path(f).to_lowercase(), path(f).to_string()));
    files.into_iter().map(|(_, f)| f).collect()
}

/// [`triage`] d'un fichier dont on n'a que le diff et le chemin complet, `disk`. `generated` : voir
/// [`Facts`].
pub fn triage_diff(file: &FileDiff, disk: &Path, generated: Option<bool>) -> (Kind, Option<Fold>) {
    let whitespace_only = file.diff.as_deref().is_some_and(|raw| whitespace_only(file.status, raw)) && decodes_faithfully(disk);
    triage(&Facts { path: &file.path, head: &diff_head(file, disk), generated, whitespace_only })
}

/// Hors UTF-8, le diff décodé peut cacher un changement : `é` devenu `è` y est le même `U+FFFD`, tout
/// comme `é` remplacé par `U+FFFD` lui-même.
fn decodes_faithfully(disk: &Path) -> bool {
    std::fs::read(disk).is_ok_and(|bytes| std::str::from_utf8(&bytes).is_ok_and(|text| !text.contains('\u{fffd}')))
}

/// Début du contenu d'un fichier : celui du disque, ou l'ancien, lu dans son diff, s'il est supprimé.
fn diff_head(file: &FileDiff, disk: &Path) -> String {
    if file.binary {
        return String::new();
    }
    if file.status == Status::Deleted {
        let removed = file.diff.iter().flat_map(|d| d.lines().skip_while(|l| !l.starts_with("@@")).filter_map(|l| l.strip_prefix('-')));
        return removed.take(HEAD_LINES).collect::<Vec<_>>().join("\n");
    }
    let mut bytes = Vec::new();
    let _ = std::fs::File::open(disk).and_then(|f| f.take(HEAD_BYTES as u64).read_to_end(&mut bytes));
    head(&bytes)
}

/// Un fichier de la fenêtre de review.
#[derive(Debug, Clone, Serialize)]
pub struct ReviewFile {
    #[serde(flatten)]
    pub file: FileDiff,
    /// Empreinte du diff, pour la case « Lu ».
    pub fingerprint: String,
    /// Empreinte du diff lu par l'utilisateur (`None` : pas lu).
    pub read: Option<String>,
    /// Replié d'office, et pourquoi.
    pub folded: Option<Fold>,
}

/// Fichiers de la changelist cible, triés pour l'affichage seulement : le reviewer reçoit le diff de
/// [`crate::vcs::files`]. `marks` : fichiers lus dans cette review.
pub fn for_review(repo: &Repo, files: Vec<FileDiff>, marks: &Marks) -> Vec<ReviewFile> {
    // Attributs illisibles : dans le doute, rien n'est généré. Perforce n'en a pas.
    let generated = match repo.kind {
        crate::vcs::Kind::Git => {
            let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
            git::flags(&repo.root, "linguist-generated", &paths).unwrap_or_default()
        }
        _ => HashMap::new(),
    };
    let sorted = |file: FileDiff| {
        let disk = repo.root.join(&file.path);
        let (kind, folded) = triage_diff(&file, &disk, generated.get(&file.path).copied());
        let (fingerprint, read) = (fingerprint(&file, &disk), marks.of(Path::new(&file.path)));
        (kind, ReviewFile { file, fingerprint, read, folded })
    };
    in_reading_order(files.into_iter().map(sorted).collect(), |f| &f.file.path)
}

/// Noms exacts, en minuscules.
const LOCKS: &[&str] = &[
    "package-lock.json",
    "npm-shrinkwrap.json",
    "yarn.lock",
    "pnpm-lock.yaml",
    "bun.lock",
    "bun.lockb",
    "deno.lock",
    "cargo.lock",
    "gemfile.lock",
    "composer.lock",
    "poetry.lock",
    "pipfile.lock",
    "pdm.lock",
    "uv.lock",
    "go.sum",
    "flake.lock",
    "mix.lock",
    "pubspec.lock",
    "podfile.lock",
    "package.resolved",
    "packages.lock.json",
    "gradle.lockfile",
    ".terraform.lock.hcl",
];

fn name(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

fn is_lock(path: &str) -> bool {
    LOCKS.contains(&name(path).to_lowercase().as_str())
}

const TEST_DIRS: &[&str] = &["test", "tests", "__tests__", "__mocks__", "e2e"];
const DOC_EXTS: &[&str] = &["md", "mdx", "markdown", "rst", "adoc", "asciidoc"];
/// Documentation avec l'extension `.txt` ou sans extension : un autre `.txt` peut être du code
/// (`CMakeLists.txt`).
const DOC_STEMS: &[&str] = &["readme", "license", "licence", "changelog", "contributing", "notice", "copying", "authors"];
const CONFIG_EXTS: &[&str] = &["json", "jsonc", "json5", "yaml", "yml", "toml", "ini", "cfg", "conf", "properties", "uproject", "uplugin"];
const CONFIG_NAMES: &[&str] =
    &[".gitignore", ".gitattributes", ".gitmodules", ".editorconfig", ".npmrc", ".nvmrc", ".prettierrc", ".prettierignore", ".eslintrc", ".eslintignore", ".dockerignore", ".p4ignore", ".env"];
/// Langages où `MenuTest` est le nom habituel du test de `Menu`.
const CAMEL_TEST_EXTS: &[&str] = &["cpp", "cc", "h", "hpp", "cs", "java", "kt", "swift", "scala", "php"];

fn kind(path: &str) -> Kind {
    let file = name(path);
    let lower = file.to_lowercase();
    // Un nom qui commence par un point n'a pas d'extension.
    let (stem, ext) = lower.rsplit_once('.').filter(|(stem, _)| !stem.is_empty()).unwrap_or((&lower, ""));
    if DOC_EXTS.contains(&ext) || (matches!(ext, "" | "txt") && DOC_STEMS.contains(&stem)) {
        return Kind::DocsOrConfig;
    }
    let dirs = path[..path.len() - file.len()].to_lowercase();
    if dirs.split(['/', '\\']).any(|d| TEST_DIRS.contains(&d)) || is_test_name(file, stem, ext) {
        return Kind::Test;
    }
    if CONFIG_EXTS.contains(&ext) || CONFIG_NAMES.contains(&lower.as_str()) || lower.starts_with(".env.") {
        return Kind::DocsOrConfig;
    }
    Kind::Code
}

/// `stem` et `ext` : de `file`, en minuscules.
fn is_test_name(file: &str, stem: &str, ext: &str) -> bool {
    if ext.is_empty() {
        return false;
    }
    let by_suffix = [".test", ".spec", "_test", "_tests", "_spec"].iter().any(|s| stem.ends_with(s));
    let camel = || {
        let stem = file.rsplit_once('.').map_or(file, |(stem, _)| stem);
        let before = stem.strip_suffix("Tests").or_else(|| stem.strip_suffix("Test"));
        // Pas `LATest` : la majuscule de `Test` doit commencer un mot.
        CAMEL_TEST_EXTS.contains(&ext) && before.and_then(|b| b.chars().last()).is_some_and(|c| c.is_lowercase() || c.is_ascii_digit())
    };
    by_suffix || matches!((stem, ext), ("test" | "tests", "rs") | ("conftest", "py")) || (ext == "py" && stem.starts_with("test_")) || camel()
}

/// Lignes où chercher une marque de code généré : après une licence, au plus.
pub const HEAD_LINES: usize = 20;
/// Assez pour ces lignes.
pub const HEAD_BYTES: usize = 4096;

/// Début d'un contenu, pour [`Facts::head`].
pub fn head(bytes: &[u8]) -> String {
    String::from_utf8_lossy(&bytes[..bytes.len().min(HEAD_BYTES)]).into_owned()
}

/// Une des premières lignes est un commentaire qui dit le fichier généré.
fn has_marker(head: &str) -> bool {
    const COMMENTS: &[&str] = &["//", "/*", "*", "#", "--", "<!--", ";", "%", "(*", "{-"];
    let marked = |line: &str| {
        ["@generated", "DO NOT EDIT"].iter().any(|marker| {
            line.match_indices(marker).any(|(i, _)| {
                // Entre guillemets, la marque est seulement citée.
                let quoted = line[..i].ends_with(['"', '\'', '`']);
                let whole = !line[i + marker.len()..].starts_with(|c: char| c.is_alphanumeric() || c == '_');
                !quoted && whole
            })
        })
    };
    let lines = head.trim_start_matches('\u{feff}').lines().take(HEAD_LINES).map(str::trim_start);
    lines.filter(|l| COMMENTS.iter().any(|c| l.starts_with(c))).any(marked)
}

/// Un fichier modifié dont le diff brut ne change que des blancs, au sens de « Ignorer les blancs »
/// (voir [`diff::unified`]) : chaque bloc garde les mêmes lignes non vides, dans le même ordre.
pub fn whitespace_only(status: Status, raw: &str) -> bool {
    if status != Status::Modified || !diff::has_hunks(raw) {
        return false;
    }
    let (mut old, mut new) = (Vec::<String>::new(), Vec::<String>::new());
    for line in raw.lines().skip_while(|l| !l.starts_with("@@")) {
        if line.starts_with("@@") {
            if old != new {
                return false;
            }
            old.clear();
            new.clear();
            continue;
        }
        let (sign, text) = match line.chars().next() {
            Some(c @ ('+' | '-' | ' ')) => (c, &line[1..]),
            Some('\\') => continue,
            _ => (' ', line),
        };
        let text: String = text.split_whitespace().collect();
        if text.is_empty() {
            continue;
        }
        if sign != '+' {
            old.push(text.clone());
        }
        if sign != '-' {
            new.push(text);
        }
    }
    old == new
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vcs::{self, Scope};
    use serde_json::json;
    use std::fs;

    fn of(path: &str) -> (Kind, Option<Fold>) {
        triage(&Facts { path, head: "", generated: None, whitespace_only: false })
    }

    fn fold(path: &str, head: &str, generated: Option<bool>, whitespace_only: bool) -> Option<Fold> {
        triage(&Facts { path, head, generated, whitespace_only }).1
    }

    #[test]
    fn kinds_of_real_paths() {
        let all = |kind, paths: &[&str]| paths.iter().for_each(|p| assert_eq!(of(p), (kind, None), "{p}"));
        all(
            Kind::Code,
            &[
                "src/changes.ts",
                "src/components/DiffView.tsx",
                "src-tauri/src/vcs/git.rs",
                "Source/PowerZ/Private/Hero.cpp",
                "Source/PowerZ/Public/Hero.h",
                "Source/PowerZ/PowerZ.Build.cs",
                "Content/Hero.uasset",
                "CMakeLists.txt",
                "Makefile",
                "vite.config.ts",
                // Noms trompeurs.
                "src/latest.ts",
                "src/contest.py",
                "src/attestation/sign.rs",
                "src/testing.ts",
                "Source/Latest.cpp",
                "Source/LATest.cpp",
                "src/SpeedTest.tsx",
                "src/blockchain.lock.ts",
                "src/yarn.lock.rs",
                "src/readme.ts",
                "docs/site/index.ts",
            ],
        );
        all(
            Kind::Test,
            &[
                "src/__tests__/changes.test.ts",
                "src/menu.spec.tsx",
                "src-tauri/tests/cli.rs",
                "src-tauri/src/vcs/tests.rs",
                "pkg/menu_test.go",
                "tools/test_menu.py",
                "Source/PowerZ/Private/Tests/HeroMove.cpp",
                "Source/PowerZ/Private/HeroTest.cpp",
                "Source/PowerZ/Private/Hero.spec.cpp",
                "tests/fixtures/menu.json",
            ],
        );
        all(
            Kind::DocsOrConfig,
            &["README.md", "LICENSE", "docs/adr/0001-x.md", "tests/README.md", "package.json", "src-tauri/Cargo.toml", ".gitignore", ".env.local", ".github/workflows/release.yml", "Config/DefaultEngine.ini", "PowerZ.uproject"],
        );
        assert!(Kind::Code < Kind::Test && Kind::Test < Kind::DocsOrConfig);
    }

    #[test]
    fn locks() {
        for path in ["package-lock.json", "app/yarn.lock", "src-tauri/Cargo.lock", "go.sum", "Gemfile.lock"] {
            assert_eq!(of(path), (Kind::DocsOrConfig, Some(Fold::Lock)), "{path}");
        }
        assert_eq!(fold("Cargo.lock", "", Some(true), true), Some(Fold::Lock));
        assert_eq!(fold("Cargo.lock", "", Some(false), false), None);
    }

    #[test]
    fn generated_files() {
        let marked = |head: &str| fold("src/api.ts", head, None, false) == Some(Fold::Generated);
        assert!(marked("// Code generated by protoc-gen-go. DO NOT EDIT.\npackage x\n"));
        assert!(marked("/**\n * Licence\n *\n * @generated SignedSource<<x>>\n */\n"));
        assert!(marked("\u{feff}# This file is automatically @generated by Cargo.\r\n"));
        assert!(marked("<!-- DO NOT EDIT -->\n"));
        // Citée, dans le code, plus bas, ou un autre mot.
        assert!(!marked("//! Cherche `@generated` et \"DO NOT EDIT\" dans les fichiers\n"));
        assert!(!marked("const MARK = '@generated';\nif (DO NOT EDIT) {}\n"));
        assert!(!marked(&format!("{}// DO NOT EDIT\n", "x\n".repeat(HEAD_LINES))));
        assert!(!marked("// @generatedBy moi, do not edit\n"));
        // `.gitattributes` l'emporte.
        assert_eq!(fold("src/api.ts", "", Some(true), false), Some(Fold::Generated));
        assert_eq!(fold("src/api.ts", "// @generated\n", Some(false), false), None);
        assert_eq!(fold("src/api.ts", "// @generated\n", Some(false), true), Some(Fold::Whitespace));
    }

    #[test]
    fn head_cut_inside_a_character() {
        assert!(head("é".repeat(HEAD_BYTES).as_bytes()).starts_with('é'));
    }

    #[test]
    fn whitespace_changes() {
        let only = |old: &str, new: &str| {
            let got = whitespace_only(Status::Modified, &diff::unified("f", old, new, false));
            // Même réponse que l'affichage « Ignorer les blancs ».
            assert_eq!(got, !diff::has_hunks(&diff::unified("f", old, new, true)), "{old:?} {new:?}");
            got
        };
        assert!(only("a\nb c\n", "a\n\n  b  c\n"));
        assert!(only("a\n\n\nb\n", "a\nb\n"));
        assert!(!only("a\nb\n", "a\nc\n"));
        assert!(!only("a\nb\n", "a\n\nc\nb\n"));
        // Une ligne déplacée, ou jointe à la précédente, n'est pas un blanc.
        assert!(!only("x\na\nb\n", "a\nb\nx\n"));
        let far = "1\n2\n3\n4\n5\n6\n7\n8\n9\n";
        assert!(!only(&format!("x\n{far}"), &format!("{far}x\n")));
        assert!(!only("// a\nb()\n", "// a b()\n"));
        // Fin de fichier, comme l'écrit p4.
        assert!(whitespace_only(Status::Modified, "@@ -1 +1 @@\n-a\n+a\n\\ No newline at end of file\n"));
        assert!(!whitespace_only(Status::Added, &diff::added("f", "\n\n")));
        assert!(!whitespace_only(Status::Modified, "--- a/f\n+++ b/f\n"));
    }

    fn folds(files: &[ReviewFile]) -> Vec<(&str, Option<Fold>)> {
        files.iter().map(|f| (f.file.path.as_str(), f.folded)).collect()
    }

    #[test]
    fn review_in_git() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let git = |args: &[&str]| {
            let out = vcs::run("git", args, root, None).unwrap();
            assert!(out.ok, "git {args:?}: {}", out.raw());
        };
        let write = |name: &str, bytes: &[u8]| fs::write(root.join(name), bytes).unwrap();
        git(&["init", "-q", "-b", "main"]);
        for (k, v) in [("user.email", "t@t"), ("user.name", "t"), ("core.autocrlf", "false")] {
            git(&["config", k, v]);
        }
        fs::create_dir(root.join("out")).unwrap();
        write(".gitattributes", b"out/** linguist-generated\nout/keep.ts -linguist-generated\n");
        write("gen.ts", b"// @generated\nun\n");
        write("ws.ts", b"un\n  deux\n");
        write("accent.cpp", b"// \xE9\nun\n");
        write("lost.cpp", b"// \xE9\nun\n");
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "x"]);

        for name in ["Cargo.lock", "README.md", "a.test.ts", "Z.ts", "b.ts", "out/api.ts"] {
            write(name, b"x\n");
        }
        write("out/keep.ts", b"// @generated\n");
        write("ws.ts", b"un\n\tdeux\n");
        write("accent.cpp", b"// \xE8\n  un\n");
        write("lost.cpp", "// \u{fffd}\n  un\n".as_bytes());
        fs::remove_file(root.join("gen.ts")).unwrap();

        let repo = Repo { kind: vcs::Kind::Git, root: root.to_path_buf(), client: None, user: None };
        let want = [
            ("accent.cpp", None),
            ("b.ts", None),
            ("gen.ts", Some(Fold::Generated)),
            ("lost.cpp", None),
            ("out/api.ts", Some(Fold::Generated)),
            ("out/keep.ts", None),
            ("ws.ts", Some(Fold::Whitespace)),
            ("Z.ts", None),
            ("a.test.ts", None),
            ("Cargo.lock", Some(Fold::Lock)),
            ("README.md", None),
        ];
        let sent = vcs::files(&repo, None, &Scope::Uncommitted).unwrap();
        for ignore_ws in [false, true] {
            let shown = for_review(&repo, vcs::files_view(&repo, None, &Scope::Uncommitted, ignore_ws, &[]).unwrap(), &Marks::default());
            assert_eq!(folds(&shown), want);
            // Le diff brut de chaque fichier reste celui envoyé au reviewer.
            for f in &shown {
                assert_eq!(f.file.diff, sent.iter().find(|s| s.path == f.file.path).unwrap().diff);
            }
        }
        // Le reviewer reçoit tous les fichiers, par chemin.
        let paths: Vec<&str> = sent.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["Cargo.lock", "README.md", "Z.ts", "a.test.ts", "accent.cpp", "b.ts", "gen.ts", "lost.cpp", "out/api.ts", "out/keep.ts", "ws.ts"]);
        assert_eq!(vcs::full_diff(&sent).matches("\n+++ ").count(), want.len());
        let json = serde_json::to_value(&for_review(&repo, sent, &Marks::default())[2]).unwrap();
        assert_eq!((&json["path"], &json["folded"]), (&json!("gen.ts"), &json!("generated")));
    }

    #[test]
    fn review_read_until_its_diff_changes() {
        use crate::changes_read::{of_changes, of_review, set};
        const ID: &str = "123e4567-e89b-12d3-a456-426614174000";
        let (tmp, app) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (root, app) = (tmp.path(), app.path());
        let write = |name: &str, bytes: &[u8]| fs::write(root.join(name), bytes).unwrap();
        for args in [["init", "-q"], ["config", "core.autocrlf"]] {
            let args: Vec<&str> = args.into_iter().chain((args[0] == "config").then_some("false")).collect();
            assert!(vcs::run("git", &args, root, None).unwrap().ok);
        }
        write("a.ts", b"un\n");
        write("b.ts", b"un\n");
        write("i.png", b"\0x");
        let repo = Repo { kind: vcs::Kind::Git, root: root.to_path_buf(), client: None, user: None };
        let shown = |ignore_ws: bool, full: &[String]| {
            let files = vcs::files_view(&repo, None, &Scope::Uncommitted, ignore_ws, full).unwrap();
            for_review(&repo, files, &Marks::load(of_review(app, ID).as_deref()))
        };
        // `None` : jamais lu ; `Some(false)` : modifié depuis.
        let states = |files: Vec<ReviewFile>| files.into_iter().map(|f| f.read.map(|r| r == f.fingerprint)).collect::<Vec<_>>();
        assert_eq!(states(shown(false, &[])), [None, None, None]);

        // Marques des Changements du même auteur : ni lues, ni modifiées.
        set(of_changes(app, ID), &root.join("a.ts").to_string_lossy(), Some("x".into())).unwrap();
        let changes = fs::read(of_changes(app, ID).unwrap()).unwrap();
        assert_eq!(states(shown(false, &[])), [None, None, None]);

        for f in shown(false, &[]) {
            set(of_review(app, ID), &f.file.path, Some(f.fingerprint)).unwrap();
        }
        let read = [Some(true); 3];
        assert_eq!(states(shown(false, &[])), read);
        // L'affichage ne décoche rien.
        let full = ["a.ts".to_string()];
        assert_eq!(states(shown(true, &[])), read);
        assert_eq!(states(shown(false, &full)), read);
        assert_eq!(states(shown(true, &full)), read);

        write("b.ts", b"un\ndeux\n");
        write("i.png", b"\0autre");
        assert_eq!(states(shown(true, &[])), [Some(true), Some(false), Some(false)]);
        set(of_review(app, ID), "a.ts", None).unwrap();
        assert_eq!(states(shown(false, &[])), [None, Some(false), Some(false)]);

        // Nouvelle review : tout repart de zéro, sauf les Changements.
        crate::review::state::clear_work_dir(app, ID);
        assert_eq!(states(shown(false, &[])), [None, None, None]);
        assert_eq!(fs::read(of_changes(app, ID).unwrap()).unwrap(), changes);
    }

    #[test]
    fn review_in_p4() {
        let ws = tempfile::tempdir().unwrap();
        let dir = ws.path().to_path_buf();
        // `.gitattributes` ne compte pas en Perforce.
        for (name, text) in [(".gitattributes", "*.cpp linguist-generated\n"), ("Hero.cpp", "b\n"), ("HeroTest.cpp", "b\n"), ("Ws.cpp", "\ta\n"), ("yarn.lock", "b\n"), ("Api.h", "// DO NOT EDIT\nb\n")] {
            fs::write(dir.join(name), text).unwrap();
        }
        let root = dir.clone();
        vcs::p4::fake::serve(move |args, stdin| {
            let name = |line: &str| line.rsplit(['/', '\\']).next().unwrap().to_string();
            let local = |n: &str| dir.join(n).to_string_lossy().into_owned();
            let rec = |n: &str, action: &str| json!({"depotFile": format!("//d/{n}"), "action": action, "type": "text", "change": "42"});
            let recs = match args {
                "opened -c 42" => vec![rec("yarn.lock", "edit"), rec("HeroTest.cpp", "edit"), rec("Ws.cpp", "edit"), rec("Old.cpp", "delete"), rec("Hero.cpp", "edit"), rec("Api.h", "add")],
                "-x - where" => stdin.lines().map(|l| json!({"depotFile": format!("//d/{}", name(l)), "path": local(&name(l))})).collect(),
                "-x - diff -du" => {
                    let new = |n: &str| if n == "Ws.cpp" { "\ta" } else { "b" };
                    return stdin.lines().map(name).map(|n| format!("--- //d/{n}\t2026\n+++ {}\t2026\n@@ -1 +1 @@\n-a\n+{}\n", local(&n), new(&n))).collect();
                }
                "print -q //d/Old.cpp#have" => return "// @generated\nvieux\n".into(),
                _ => panic!("commande p4 inattendue : {args}"),
            };
            recs.iter().map(|r| format!("{r}\n")).collect()
        });
        let repo = Repo { kind: vcs::Kind::P4, root, client: Some("ws".into()), user: None };
        let shown = for_review(&repo, vcs::files_view(&repo, Some("42"), &Scope::All, false, &[]).unwrap(), &Marks::default());
        assert_eq!(
            folds(&shown),
            [
                ("Api.h", Some(Fold::Generated)),
                ("Hero.cpp", None),
                ("Old.cpp", Some(Fold::Generated)),
                ("Ws.cpp", Some(Fold::Whitespace)),
                ("HeroTest.cpp", None),
                ("yarn.lock", Some(Fold::Lock)),
            ]
        );
    }
}

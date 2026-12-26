//! Tri des Changements (.scratch/changements/spec.md, « Relecture guidée ») : ce qui se lit en
//! premier, et ce qui se replie d'office. Règles fixes, sans modèle. Dans le doute, un fichier est
//! du code et reste déplié.

use crate::vcs::{diff, Status};
use serde::Serialize;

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
}

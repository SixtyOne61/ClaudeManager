//! Fichiers du dossier d'une conversation, proposés par le menu `@…` de la zone de saisie
//! (src/components/FileMenu.tsx).
//!
//! Parcours avec la crate `ignore` (celle de ripgrep) : `.gitignore`, `.ignore`, exclusions
//! globales de git et `.git/info/exclude` sont respectés, même hors dépôt git. Les fichiers
//! cachés sont gardés (`.env.example`, `.github/…`) sauf le dossier `.git`. Parcours limité en
//! nombre de fichiers et en profondeur, résultat gardé quelques secondes par dossier.
//!
//! Lecture seule : seuls les noms sont lus, jamais le contenu.

use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Au-delà, le parcours s'arrête (liste marquée incomplète).
pub const MAX_FILES: usize = 20_000;
/// Profondeur maximale sous le dossier de la conversation.
pub const MAX_DEPTH: usize = 24;
/// Durée pendant laquelle une liste est resservie sans relire le disque.
const CACHE_TTL: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileList {
    /// Chemins relatifs au dossier, séparés par `/`, triés.
    pub files: Vec<String>,
    /// La limite de fichiers a été atteinte : la liste est partielle.
    pub truncated: bool,
}

/// Fichiers de `dir` (relatifs, `/`), en respectant les règles d'exclusion de git.
pub fn walk(dir: &Path, max_files: usize, max_depth: usize) -> FileList {
    let walker = ignore::WalkBuilder::new(dir)
        .hidden(false)
        .require_git(false)
        .max_depth(Some(max_depth))
        .filter_entry(|e| e.file_name() != ".git")
        .build();
    let mut files = Vec::new();
    let mut truncated = false;
    for entry in walker.flatten() {
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(dir) else { continue };
        let parts: Vec<_> = rel.components().map(|c| c.as_os_str().to_string_lossy()).collect();
        if parts.is_empty() {
            continue;
        }
        if files.len() >= max_files {
            truncated = true;
            break;
        }
        files.push(parts.join("/"));
    }
    files.sort();
    FileList { files, truncated }
}

/// Dernière liste lue par dossier, resservie pendant `CACHE_TTL`.
#[derive(Default)]
pub struct FileListCache(Mutex<HashMap<PathBuf, (Instant, Arc<FileList>)>>);

impl FileListCache {
    pub fn get(&self, dir: &Path) -> Arc<FileList> {
        if let Some((at, list)) = self.0.lock().unwrap().get(dir) {
            if at.elapsed() < CACHE_TTL {
                return list.clone();
            }
        }
        // Parcours hors verrou : un autre dossier n'attend pas celui-ci.
        let list = Arc::new(walk(dir, MAX_FILES, MAX_DEPTH));
        let mut map = self.0.lock().unwrap();
        map.retain(|_, (at, _)| at.elapsed() < CACHE_TTL);
        map.insert(dir.to_path_buf(), (Instant::now(), list.clone()));
        list
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, rel: &str, text: &str) {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    #[test]
    fn respecte_gitignore_et_ignore_le_dossier_git() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        write(root, ".gitignore", "target/\n*.log\n/secret.txt\n");
        write(root, "src/main.rs", "");
        write(root, "src/deep/mod.rs", "");
        write(root, "README.md", "");
        write(root, ".env.example", "");
        write(root, "target/debug/app.exe", "");
        write(root, "build.log", "");
        write(root, "src/trace.log", "");
        write(root, "secret.txt", "");
        write(root, "src/secret.txt", "");
        write(root, ".git/config", "");
        // .gitignore d'un sous-dossier.
        write(root, "web/.gitignore", "dist\n");
        write(root, "web/dist/bundle.js", "");
        write(root, "web/index.ts", "");

        let list = walk(root, MAX_FILES, MAX_DEPTH);
        assert!(!list.truncated);
        assert_eq!(
            list.files,
            vec![
                ".env.example",
                ".gitignore",
                "README.md",
                "src/deep/mod.rs",
                "src/main.rs",
                "src/secret.txt",
                "web/.gitignore",
                "web/index.ts",
            ]
        );
    }

    #[test]
    fn limite_le_nombre_et_la_profondeur() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        for i in 0..5 {
            write(root, &format!("f{i}.txt"), "");
        }
        write(root, "a/b/c/loin.txt", "");

        let list = walk(root, 3, MAX_DEPTH);
        assert!(list.truncated);
        assert_eq!(list.files.len(), 3);

        let list = walk(root, MAX_FILES, 2);
        assert!(!list.truncated);
        assert!(!list.files.iter().any(|f| f.ends_with("loin.txt")));
        assert_eq!(list.files.len(), 5);
    }

    #[test]
    fn cache_resert_la_liste_quelques_secondes() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        write(root, "a.txt", "");
        let cache = FileListCache::default();
        assert_eq!(cache.get(root).files, vec!["a.txt"]);
        write(root, "b.txt", "");
        assert_eq!(cache.get(root).files, vec!["a.txt"]);
    }
}

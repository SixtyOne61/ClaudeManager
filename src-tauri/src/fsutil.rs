//! Petits utilitaires de fichiers et de temps partagés par les modules.

use serde_json::Value;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const DAY_MS: u64 = 24 * 60 * 60 * 1000;

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Écrit dans un fichier temporaire propre au processus, le force sur le disque, puis le
/// renomme : aucun lecteur (ni un autre processus qui écrit le même fichier) ne voit un
/// fichier à moitié écrit. Crée le dossier parent au besoin.
pub fn write_atomic(path: &Path, data: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(dir)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(format!(".tmp-{}", std::process::id()));
    let tmp = PathBuf::from(tmp);
    let written = std::fs::File::create(&tmp).and_then(|mut f| {
        f.write_all(data)?;
        f.sync_all()
    });
    written.and_then(|()| std::fs::rename(&tmp, path)).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

/// Contenu JSON d'un fichier (`None` : absent ou illisible).
pub fn read_json(path: &Path) -> Option<Value> {
    serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()
}

/// Chemin comparable : `/` partout, sans `/` final, insensible à la casse sous Windows seulement.
pub fn path_key(path: &str) -> String {
    let p = path.replace('\\', "/");
    let p = p.trim_end_matches('/');
    if cfg!(windows) {
        p.to_lowercase()
    } else {
        p.to_string()
    }
}

/// Même chemin, au sens de [`path_key`] (sans toucher au disque).
pub fn same_path(a: &str, b: &str) -> bool {
    path_key(a) == path_key(b)
}

/// Texte sur une ligne : toute suite d'espaces ou de retours à la ligne devient un espace.
pub fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_atomic_creates_dir_and_replaces() {
        let tmp = tempfile::tempdir().unwrap();
        let f = tmp.path().join("a").join("b.json");
        write_atomic(&f, b"1").unwrap();
        write_atomic(&f, b"{\"x\":2}").unwrap();
        assert_eq!(read_json(&f), Some(serde_json::json!({ "x": 2 })));
        assert_eq!(std::fs::read_dir(f.parent().unwrap()).unwrap().count(), 1);
    }

    #[test]
    fn read_json_absent_or_invalid() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(read_json(&tmp.path().join("x")), None);
        std::fs::write(tmp.path().join("y"), "pas du json").unwrap();
        assert_eq!(read_json(&tmp.path().join("y")), None);
    }

    #[test]
    fn same_path_rules() {
        assert!(same_path("C:\\a\\b\\", "C:/a/b"));
        assert_eq!(same_path("/A/b", "/a/b"), cfg!(windows));
    }

    #[test]
    fn one_line_collapses() {
        assert_eq!(one_line("  a\n\t b  c "), "a b c");
    }
}

//! Photos de tour (ADR 0015) : en git, l'état des fichiers au début et à la fin de chaque tour,
//! pour les vérifications de fin de tour (checks/turn.rs) et les Changements.
//!
//! Une photo garde le commit `HEAD` et les fichiers modifiés ou non suivis (non ignorés). Un
//! fichier absent de la photo était identique à `HEAD`. La photo de fin garde aussi les fichiers de
//! celle de début encore sur le disque, même commités ou ignorés depuis : sans cela, on ne saurait
//! pas s'ils ont changé.
//!
//! `%APPDATA%\claude-manager\turns\<conversation>\` :
//! - `<début du tour>-start.json` et `<début du tour>-end.json` ([`Photo`]). Un `-start.json` vide
//!   est un tour sans photo : git trop lent ou en erreur ;
//! - `contents\<sha256>` : contenus des fichiers, chacun une seule fois ;
//! - `threads.json` : fils de commentaire des Changements (changes_threads.rs) ;
//! - `read.json` : fichiers lus dans les Changements (changes_read.rs) ;
//! - `reviewer` : conversation reviewer, jamais photographiée.
//!
//! Le hook prend les photos ; l'app prend celle de fin d'un tour interrompu, qui n'a pas de hook.
//! Rien n'est écrit dans le dépôt.

use crate::fsutil::{now_ms, write_atomic};
use crate::vcs::{self, diff::is_binary};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Date et taille d'un fichier (`None` : absent).
pub type Stamp = Option<(u64, u64)>;

/// Au-delà, le contenu n'est pas gardé.
pub const MAX_CONTENT_BYTES: u64 = 5 * 1024 * 1024;
/// Un fichier modifié si peu de temps avant la photo précédente est relu : il a pu changer juste
/// après sans que sa date ne bouge (précision de 2 s sur certains disques).
const RACY_MS: u64 = 2000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Content {
    /// Gardé dans `contents\<sha256>`.
    Kept(String),
    /// Binaire, ou trop gros.
    Opaque,
    /// Fichier absent ou illisible, dossier (dépôt imbriqué), lien symbolique.
    Missing,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub stamp: Stamp,
    pub content: Content,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Photo {
    /// ms depuis 1970, avant la lecture des fichiers.
    pub taken_at: u64,
    /// Racine du dépôt.
    pub repo: PathBuf,
    /// `None` : dépôt sans commit.
    pub head: Option<String>,
    /// Fichiers modifiés, supprimés ou non suivis, relatifs à la racine du dépôt (et, à la fin d'un
    /// tour, ceux de la photo de début encore présents).
    pub files: BTreeMap<String, Entry>,
}

/// Photos d'un tour.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Turn {
    /// ms depuis 1970.
    pub started_at: u64,
    pub start: Option<Photo>,
    /// À défaut de photo de fin, celle du début du tour suivant.
    pub end: Option<Photo>,
}

#[derive(Clone, Copy)]
enum Moment {
    Start,
    End,
}

fn root_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("turns")
}

/// Dossier des photos d'une conversation (`None` : identifiant invalide).
pub fn dir(app_dir: &Path, session_id: &str) -> Option<PathBuf> {
    crate::actions::validate_session_id(session_id).ok()?;
    Some(root_dir(app_dir).join(session_id))
}

fn photo_file(dir: &Path, started_at: u64, moment: Moment) -> PathBuf {
    let name = match moment {
        Moment::Start => "start",
        Moment::End => "end",
    };
    dir.join(format!("{started_at}-{name}.json"))
}

fn read_photo(dir: &Path, started_at: u64, moment: Moment) -> Option<Photo> {
    serde_json::from_slice(&std::fs::read(photo_file(dir, started_at, moment)).ok()?).ok()
}

fn write_photo(dir: &Path, started_at: u64, moment: Moment, photo: &Photo) {
    if let Ok(data) = serde_json::to_vec(photo) {
        let _ = write_atomic(&photo_file(dir, started_at, moment), &data);
    }
}

/// Débuts des tours connus, dans l'ordre.
fn started(dir: &Path) -> Vec<u64> {
    let names = std::fs::read_dir(dir).into_iter().flatten().flatten().map(|e| e.file_name());
    let mut all: Vec<u64> = names.filter_map(|n| n.to_str()?.strip_suffix("-start.json")?.parse().ok()).collect();
    all.sort_unstable();
    all
}

/// État actuel de l'arbre de travail du dépôt qui contient `root`, sans lire les contenus.
pub fn look(root: &Path) -> Option<Photo> {
    look_at(vcs::git::detect(root)?.root).ok()
}

/// [`look`] à la racine d'un dépôt, avec l'erreur de git.
pub fn look_at(repo: PathBuf) -> Result<Photo, String> {
    let taken_at = now_ms();
    let entry = |p: String| {
        let stamp = crate::sessions::file_stamp(&repo.join(&p));
        (p, Entry { stamp, content: Content::Missing })
    };
    let files = vcs::git::dirty_paths(&repo)?.into_iter().map(entry).collect();
    Ok(Photo { taken_at, head: vcs::git::head_commit(&repo), files, repo })
}

/// Range un contenu dans `contents`, s'il n'y est pas déjà.
fn keep(contents: &Path, bytes: &[u8]) -> std::io::Result<String> {
    let hash: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
    let path = contents.join(&hash);
    // La taille écarte un fichier tronqué par un arrêt brutal.
    if std::fs::metadata(&path).is_ok_and(|m| m.len() == bytes.len() as u64) {
        return Ok(hash);
    }
    // Sans forcer l'écriture sur le disque : trop lent pour des centaines de fichiers.
    let tmp = contents.join(format!("{hash}.tmp-{}", std::process::id()));
    std::fs::write(&tmp, bytes).and_then(|()| std::fs::rename(&tmp, &path)).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })?;
    Ok(hash)
}

/// Contenu d'un fichier du disque, ou pourquoi il n'est pas gardé ([`Content::Opaque`] ou
/// [`Content::Missing`]).
pub fn read_text(path: &Path) -> Result<Vec<u8>, Content> {
    let meta = std::fs::symlink_metadata(path).map_err(|_| Content::Missing)?;
    if !meta.is_file() {
        return Err(Content::Missing);
    }
    if meta.len() > MAX_CONTENT_BYTES {
        return Err(Content::Opaque);
    }
    match std::fs::read(path) {
        Ok(bytes) if is_binary(&bytes) => Err(Content::Opaque),
        Ok(bytes) => Ok(bytes),
        Err(_) => Err(Content::Missing),
    }
}

fn read_content(path: &Path, contents: &Path) -> Content {
    match read_text(path) {
        Ok(bytes) => keep(contents, &bytes).map_or(Content::Missing, Content::Kept),
        Err(content) => content,
    }
}

/// Photo avec les contenus. Un fichier inchangé depuis `previous` n'est pas relu. `also` : photo
/// dont les fichiers encore présents sont gardés aussi.
fn capture(dir: &Path, root: &Path, previous: Option<&Photo>, also: Option<&Photo>) -> Option<Photo> {
    let mut photo = look(root)?;
    for path in also.iter().flat_map(|p| p.files.keys()) {
        let full = photo.repo.join(path);
        if full.is_file() && !photo.files.contains_key(path) {
            let stamp = crate::sessions::file_stamp(&full);
            photo.files.insert(path.clone(), Entry { stamp, content: Content::Missing });
        }
    }
    let contents = dir.join("contents");
    std::fs::create_dir_all(&contents).ok()?;
    let previous = previous.filter(|p| p.repo == photo.repo);
    for (path, entry) in &mut photo.files {
        let known = previous.and_then(|p| {
            let old = p.files.get(path)?;
            let settled = old.stamp?.0.saturating_add(RACY_MS) < p.taken_at;
            (settled && old.stamp == entry.stamp && old.content != Content::Missing).then(|| old.content.clone())
        });
        entry.content = known.unwrap_or_else(|| read_content(&photo.repo.join(path), &contents));
    }
    Some(photo)
}

/// Début du tour ouvert à `at` dans le dossier `root`.
pub fn start(app_dir: &Path, session_id: &str, root: &Path, at: u64) {
    let Some(dir) = dir(app_dir, session_id) else { return };
    if vcs::git::detect(root).is_none() {
        return;
    }
    if is_reviewer(app_dir, session_id) {
        mark_reviewer(app_dir, session_id);
        return;
    }
    let previous = started(&dir).last().and_then(|&t| read_photo(&dir, t, Moment::End).or_else(|| read_photo(&dir, t, Moment::Start)));
    // Tour noté avant la photo : si elle échoue, la fin du tour précédent ne sera pas cherchée
    // plus loin. `create_new` : deux hooks simultanés ne photographient qu'une fois.
    if std::fs::create_dir_all(&dir).is_err() || std::fs::File::create_new(photo_file(&dir, at, Moment::Start)).is_err() {
        return;
    }
    if let Some(photo) = capture(&dir, root, previous.as_ref(), None) {
        write_photo(&dir, at, Moment::Start, &photo);
    }
}

/// Fin du dernier tour, s'il a une photo de début et pas encore de fin.
pub fn end(app_dir: &Path, session_id: &str) {
    let Some(dir) = dir(app_dir, session_id) else { return };
    let Some(at) = started(&dir).last().copied() else { return };
    if photo_file(&dir, at, Moment::End).exists() {
        return;
    }
    let Some(before) = read_photo(&dir, at, Moment::Start) else { return };
    let Some(photo) = capture(&dir, &before.repo, Some(&before), Some(&before)) else { return };
    // Un nouveau tour a commencé pendant la photo : elle peut contenir son travail.
    if started(&dir).last() == Some(&at) {
        write_photo(&dir, at, Moment::End, &photo);
    }
}

/// Photo du début du tour ouvert à `at`.
pub fn at_start(app_dir: &Path, session_id: &str, at: u64) -> Option<Photo> {
    read_photo(&dir(app_dir, session_id)?, at, Moment::Start)
}

/// Tours connus de la conversation, dans l'ordre.
pub fn turns(app_dir: &Path, session_id: &str) -> Vec<Turn> {
    let Some(dir) = dir(app_dir, session_id) else { return Vec::new() };
    let mut out: Vec<Turn> = started(&dir)
        .into_iter()
        .map(|t| Turn { started_at: t, start: read_photo(&dir, t, Moment::Start), end: read_photo(&dir, t, Moment::End) })
        .collect();
    for i in 1..out.len() {
        let next = out[i].start.clone();
        let turn = &mut out[i - 1];
        if let (None, Some(start)) = (&turn.end, &turn.start) {
            turn.end = next.filter(|n| n.repo == start.repo);
        }
    }
    out
}

/// Contenu gardé sous `hash` ([`Content::Kept`]).
pub fn content(app_dir: &Path, session_id: &str, hash: &str) -> Option<Vec<u8>> {
    if hash.is_empty() || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    std::fs::read(dir(app_dir, session_id)?.join("contents").join(hash)).ok()
}

fn reviewer_file(app_dir: &Path, session_id: &str) -> Option<PathBuf> {
    Some(dir(app_dir, session_id)?.join("reviewer"))
}

/// Retenu même quand la review est close.
fn mark_reviewer(app_dir: &Path, session_id: &str) {
    let Some(path) = reviewer_file(app_dir, session_id).filter(|p| !p.exists()) else { return };
    let _ = path.parent().map(std::fs::create_dir_all);
    let _ = std::fs::write(path, "");
}

fn is_reviewer(app_dir: &Path, session_id: &str) -> bool {
    reviewer_file(app_dir, session_id).is_some_and(|p| p.exists()) || crate::checks::turn::is_reviewer(app_dir, session_id)
}

/// Hand off : la suite d'un reviewer n'est pas photographiée non plus.
pub fn inherit(app_dir: &Path, parent: &str, successor: &str) {
    if is_reviewer(app_dir, parent) {
        mark_reviewer(app_dir, successor);
    }
}

/// Conversation archivée ou mise à la Corbeille : supprime ses photos. Une conversation reviewer
/// reste marquée, au cas où elle serait restaurée.
pub fn remove(app_dir: &Path, session_id: &str) {
    let Some(dir) = dir(app_dir, session_id).filter(|d| d.is_dir()) else { return };
    let reviewer = dir.join("reviewer").exists();
    let _ = std::fs::remove_dir_all(&dir);
    if reviewer {
        mark_reviewer(app_dir, session_id);
    }
}

/// Supprime les photos des conversations qui n'existent plus (`keep(id)` faux), si leur dossier
/// n'a pas changé depuis `min_age_ms` (comme [`crate::fsutil::remove_stale_session_files`]).
pub fn purge(app_dir: &Path, keep: impl Fn(&str) -> bool, min_age_ms: u64) {
    let limit = now_ms().saturating_sub(min_age_ms);
    for path in std::fs::read_dir(root_dir(app_dir)).into_iter().flatten().flatten().map(|e| e.path()) {
        let Some(id) = path.file_name().and_then(|n| n.to_str()) else { continue };
        if !keep(id) && crate::sessions::file_stamp(&path).is_some_and(|(mtime, _)| mtime <= limit) {
            let _ = std::fs::remove_dir_all(&path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fsutil::DAY_MS;
    use std::fs;

    const ID: &str = "123e4567-e89b-12d3-a456-426614174000";
    const ID2: &str = "223e4567-e89b-12d3-a456-426614174000";

    fn git(dir: &Path, args: &[&str]) {
        let out = vcs::run("git", args, dir, None).unwrap();
        assert!(out.ok, "git {args:?}: {}", out.raw());
    }

    fn repo() -> tempfile::TempDir {
        let tmp = tempfile::tempdir().unwrap();
        let d = tmp.path();
        git(d, &["init", "-q", "-b", "main"]);
        for (k, v) in [("user.email", "t@t"), ("user.name", "t"), ("core.autocrlf", "false")] {
            git(d, &["config", k, v]);
        }
        fs::write(d.join(".gitignore"), "ignored.txt\n").unwrap();
        for f in ["clean.ts", "dirty.ts", "gone.ts", "é.ts"] {
            fs::write(d.join(f), "un\n").unwrap();
        }
        git(d, &["add", "-A"]);
        git(d, &["commit", "-q", "-m", "init"]);
        tmp
    }

    fn contents(app: &Path) -> usize {
        fs::read_dir(dir(app, ID).unwrap().join("contents")).unwrap().count()
    }

    fn text(app: &Path, photo: &Photo, path: &str) -> String {
        match &photo.files[path].content {
            Content::Kept(hash) => String::from_utf8(content(app, ID, hash).unwrap()).unwrap(),
            other => panic!("{path}: {other:?}"),
        }
    }

    #[test]
    fn photographs_both_ends_of_a_turn() {
        let (tmp, app) = (repo(), tempfile::tempdir().unwrap());
        let (d, app) = (tmp.path(), app.path());
        fs::write(d.join("dirty.ts"), "avant\n").unwrap();
        fs::write(d.join("new.ts"), "avant\n").unwrap();
        fs::write(d.join("ignored.txt"), "x\n").unwrap();
        fs::remove_file(d.join("gone.ts")).unwrap();
        start(app, ID, d, 10);
        fs::write(d.join("dirty.ts"), "pendant\n").unwrap();
        fs::write(d.join("é.ts"), "pendant\n").unwrap();
        end(app, ID);

        let turns = turns(app, ID);
        let (a, b) = (turns[0].start.as_ref().unwrap(), turns[0].end.as_ref().unwrap());
        assert_eq!((turns.len(), turns[0].started_at), (1, 10));
        // Fichiers propres et ignorés absents.
        assert_eq!(a.files.keys().collect::<Vec<_>>(), ["dirty.ts", "gone.ts", "new.ts"]);
        assert_eq!((text(app, a, "dirty.ts"), text(app, a, "new.ts")), ("avant\n".into(), "avant\n".into()));
        assert_eq!(a.files["gone.ts"], Entry { stamp: None, content: Content::Missing });
        assert_eq!((text(app, b, "dirty.ts"), text(app, b, "é.ts"), text(app, b, "new.ts")), ("pendant\n".into(), "pendant\n".into(), "avant\n".into()));
        assert!(a.head.is_some() && a.head == b.head);
        // « avant » et « pendant », une fois chacun.
        assert_eq!(contents(app), 2);
        assert_eq!(content(app, ID, "../../x"), None);
    }

    #[test]
    fn file_committed_during_the_turn() {
        let (tmp, app) = (repo(), tempfile::tempdir().unwrap());
        let (d, app) = (tmp.path(), app.path());
        fs::write(d.join("dirty.ts"), "avant\n").unwrap();
        start(app, ID, d, 10);
        fs::write(d.join("dirty.ts"), "pendant\n").unwrap();
        git(d, &["commit", "-qam", "tour"]);
        end(app, ID);
        let t = turns(app, ID).remove(0);
        let (a, b) = (t.start.unwrap(), t.end.unwrap());
        assert_eq!(text(app, &a, "dirty.ts"), "avant\n");
        assert_eq!(text(app, &b, "dirty.ts"), "pendant\n");
        assert!(b.files.len() == 1 && a.head != b.head);
    }

    #[test]
    fn unchanged_content_is_stored_once_and_not_reread() {
        let (tmp, app) = (repo(), tempfile::tempdir().unwrap());
        let (d, app) = (tmp.path(), app.path());
        let file = d.join("dirty.ts");
        fs::write(&file, "avant\n").unwrap();
        start(app, ID, d, 10);
        end(app, ID);
        start(app, ID, d, 20);
        assert_eq!(contents(app), 1);

        // Date ancienne et inchangée : le contenu de la photo précédente est repris sans lecture.
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
        let set_old = || fs::File::options().write(true).open(&file).unwrap().set_modified(old).unwrap();
        set_old();
        end(app, ID);
        fs::write(&file, "AVANT\n").unwrap();
        set_old();
        start(app, ID, d, 30);
        assert_eq!(text(app, &at_start(app, ID, 30).unwrap(), "dirty.ts"), "avant\n");
        // Date différente : relu.
        fs::write(&file, "APRES\n").unwrap();
        end(app, ID);
        assert_eq!(text(app, turns(app, ID)[2].end.as_ref().unwrap(), "dirty.ts"), "APRES\n");
    }

    #[test]
    fn binary_and_large_files_are_not_copied() {
        let (tmp, app) = (repo(), tempfile::tempdir().unwrap());
        let (d, app) = (tmp.path(), app.path());
        fs::write(d.join("a.bin"), [1, 0, 2]).unwrap();
        fs::write(d.join("big.txt"), vec![b'x'; MAX_CONTENT_BYTES as usize + 1]).unwrap();
        start(app, ID, d, 10);
        let photo = at_start(app, ID, 10).unwrap();
        assert_eq!((&photo.files["a.bin"].content, &photo.files["big.txt"].content), (&Content::Opaque, &Content::Opaque));
        assert_eq!(photo.files["big.txt"].stamp.unwrap().1, MAX_CONTENT_BYTES + 1);
        assert_eq!(contents(app), 0);
    }

    #[test]
    fn missing_end_is_the_next_start() {
        let (tmp, app) = (repo(), tempfile::tempdir().unwrap());
        let (d, app) = (tmp.path(), app.path());
        start(app, ID, d, 10);
        fs::write(d.join("dirty.ts"), "pendant\n").unwrap();
        start(app, ID, d, 20);
        assert_eq!(turns(app, ID)[0].end, at_start(app, ID, 20));
        assert_eq!(turns(app, ID)[1].end, None);
        // Tour suivant sans photo (hook trop lent) : on ne cherche pas plus loin.
        fs::write(photo_file(&dir(app, ID).unwrap(), 30, Moment::Start), "").unwrap();
        end(app, ID);
        start(app, ID, d, 40);
        let all = turns(app, ID);
        assert_eq!((all[1].end.is_some(), all[2].start.is_some(), all[2].end.is_some()), (false, false, false));
    }

    #[test]
    fn reviewers_and_folders_without_git_are_skipped() {
        let (tmp, app) = (repo(), tempfile::tempdir().unwrap());
        let (d, app) = (tmp.path(), app.path());
        let plain = tempfile::tempdir().unwrap();
        start(app, ID, plain.path(), 10);
        assert!(!root_dir(app).exists());

        let review = |reviewer: &str| crate::review::state::Review { author_id: ID2.into(), reviewer_id: reviewer.into(), ..Default::default() };
        crate::review::state::save(app, &review(ID)).unwrap();
        start(app, ID, d, 10);
        assert!(turns(app, ID).is_empty());
        // Review suivante, avec un autre reviewer ; puis conversation archivée et restaurée.
        crate::review::state::save(app, &review("323e4567-e89b-12d3-a456-426614174000")).unwrap();
        remove(app, ID);
        start(app, ID, d, 20);
        assert!(turns(app, ID).is_empty());
        // L'auteur, lui, est photographié.
        start(app, ID2, d, 20);
        assert_eq!(turns(app, ID2).len(), 1);
        inherit(app, ID, ID2);
        start(app, ID2, d, 30);
        assert_eq!(turns(app, ID2).len(), 1);
    }

    #[test]
    fn photos_leave_with_the_conversation() {
        let (tmp, app) = (repo(), tempfile::tempdir().unwrap());
        let (d, app) = (tmp.path(), app.path());
        for id in [ID, ID2] {
            start(app, id, d, 10);
        }
        remove(app, ID);
        assert!(!dir(app, ID).unwrap().exists());
        // Fin de tour tardive : rien n'est recréé.
        end(app, ID);
        assert!(!dir(app, ID).unwrap().exists());

        start(app, ID, d, 10);
        purge(app, |_| false, DAY_MS);
        assert!(dir(app, ID).unwrap().exists());
        purge(app, |id| id == ID, 0);
        assert!(dir(app, ID).unwrap().exists() && !dir(app, ID2).unwrap().exists());
    }

    /// Mesure à la main : `PHOTO_REPO=<dépôt> cargo test --release photo_duration -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn photo_duration() {
        let repo = PathBuf::from(std::env::var("PHOTO_REPO").unwrap());
        let app = tempfile::tempdir().unwrap();
        for i in 1..=5 {
            let t = std::time::Instant::now();
            start(app.path(), ID, &repo, i);
            let a = t.elapsed();
            end(app.path(), ID);
            println!("début {a:?}, fin {:?}, {:?} fichiers", t.elapsed() - a, at_start(app.path(), ID, i).map(|p| p.files.len()));
        }
    }
}

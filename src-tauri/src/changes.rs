//! Changements d'une conversation : ce qu'elle a modifié.
//!
//! En git, en entier ou pendant un tour, à partir de ses photos de tour (turn_photo.rs, ADR 0015) :
//!
//! - Toute la conversation : de la première photo à l'état actuel des fichiers. Un tour : de sa
//!   photo de début à sa photo de fin, ou à l'état actuel pour le dernier tour s'il n'en a pas.
//! - Contenu d'un fichier à une photo : la copie de la photo, sinon le fichier dans son `HEAD`.
//! - Un fichier revenu à son contenu de départ n'est pas listé.
//! - Un binaire, ou un fichier trop gros pour être copié, est listé sans diff.
//!
//! En Perforce, toute la conversation seulement ([`p4_files`]) : les fichiers de ses outils d'édition
//! et ceux de sa changelist, comparés au dépôt ou à la photo de départ de son ticket.

use crate::changes_read::{fingerprint, Marks};
use crate::changes_triage::{self as triage, Facts, Fold};
use crate::changes_why::{self as why, Asked, Block, Piece, Story};
use crate::fsutil::path_key;
use crate::jsonl::{str_at, Lines};
use crate::sessions::{classify_user, clean_prompt, content_text, file_stamp, UserKind};
use crate::turn_photo::{self, Content, Entry, Photo, Stamp, Turn};
use crate::ui_error::ui_err;
use crate::config::{tool_for, ExternalDiffTool};
use crate::vcs::git::{self, Blob};
use crate::vcs::{self, changelist, diff, external, ticket, FileDiff, Repo, Scope, Status};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::cell::OnceCell;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::io::Read;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

/// Longueur maximale du début de la demande.
const PROMPT_MAX_CHARS: usize = 200;
/// Le premier tour connu peut commencer à l'heure de son hook, un peu après l'heure du message.
const FIRST_PROMPT_MARGIN_MS: u64 = 2000;
/// Un fichier git LFS est remplacé dans le commit par ce petit texte.
const LFS_POINTER: &[u8] = b"version https://git-lfs.github.com/spec/";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Origin {
    /// Touché par un outil d'édition de la conversation ou d'un de ses sous-agents.
    Tools,
    /// Shell, autre conversation, utilisateur… : on ne sait pas.
    Uncertain,
}

#[derive(Debug, Clone, Serialize)]
pub struct ChangedFile {
    #[serde(flatten)]
    pub file: FileDiff,
    pub origin: Origin,
    /// Empreinte du diff, pour la case « Lu ». `None` pour un tour : elle ne vaut que pour toute la
    /// conversation.
    pub fingerprint: Option<String>,
    /// Empreinte du diff lu par l'utilisateur (`None` : pas lu).
    pub read: Option<String>,
    /// Replié d'office, et pourquoi.
    pub folded: Option<Fold>,
}

/// Dans l'ordre de lecture : code, tests, documentation et configuration, puis alphabétique.
fn in_reading_order(mut files: Vec<(triage::Kind, ChangedFile)>) -> Vec<ChangedFile> {
    files.sort_by_cached_key(|(kind, f)| (*kind, f.file.path.to_lowercase(), f.file.path.clone()));
    files.into_iter().map(|(_, f)| f).collect()
}

impl ChangedFile {
    /// Avec de quoi afficher sa case « Lu ». `disk` : son chemin complet.
    fn readable(mut self, marks: &Marks, disk: &Path) -> Self {
        self.fingerprint = Some(fingerprint(&self.file, disk));
        self.read = marks.of(disk);
        self
    }
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct Changes {
    /// Racine du dépôt où la conversation travaille (`None` : aucun tour photographié). Un fichier
    /// d'un autre dépôt (conversation passée dans un worktree) a son chemin complet.
    pub root: Option<PathBuf>,
    pub files: Vec<ChangedFile>,
    /// Autres dépôts où elle a travaillé, supprimés depuis (worktree) : changements inconnus.
    pub gone: Vec<PathBuf>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Stats {
    pub files: usize,
    pub added: usize,
    pub removed: usize,
    /// Fichiers d'origine incertaine, parmi `files`.
    pub uncertain: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TurnInfo {
    /// Identifiant du tour, à redonner à [`files`].
    pub id: u64,
    /// ms depuis 1970 : heure de la demande, à défaut celle de la photo.
    pub started_at: u64,
    /// `None` : tour en cours, ou dernier tour sans photo de fin.
    pub ended_at: Option<u64>,
    /// Début de la demande, sur une ligne. `None` : tour ouvert sans message (tâche de fond).
    pub prompt: Option<String>,
    /// `None` : changements inconnus, voir `error`.
    pub stats: Option<Stats>,
    pub error: Option<String>,
    /// Première et dernière lignes du `.jsonl` écrites par l'agent pendant le tour : place de la
    /// ligne de fin de tour dans la conversation. `None` : pas de réponse.
    pub reply_lines: Option<(u32, u32)>,
}

/// Contenu d'un fichier à un moment donné.
enum Side {
    Absent,
    /// Binaire, trop gros ou illisible ; date et taille si on les connaît.
    Opaque { stamp: Stamp, from_git: bool },
    Text { bytes: Vec<u8>, from_git: bool },
}

/// Un fichier changé, avec ses deux contenus.
struct Delta {
    path: String,
    before: Side,
    after: Side,
    /// Commits des deux photos.
    heads: [Option<String>; 2],
    /// `after` est l'état actuel.
    live: bool,
}

fn disk_side(path: &Path) -> Side {
    match turn_photo::read_text(path) {
        Ok(bytes) => Side::Text { bytes, from_git: false },
        // Un dossier est un sous-module ou un dépôt imbriqué, pas un fichier.
        Err(_) if path.is_dir() => Side::Absent,
        Err(_) => file_stamp(path).map_or(Side::Absent, |s| Side::Opaque { stamp: Some(s), from_git: false }),
    }
}

/// Fichier présent dans la photo.
fn photo_side(app_dir: &Path, session_id: &str, path: &Path, entry: &Entry) -> Side {
    match &entry.content {
        Content::Kept(hash) => match turn_photo::content(app_dir, session_id, hash) {
            Some(bytes) => Side::Text { bytes, from_git: false },
            None => Side::Opaque { stamp: entry.stamp, from_git: false },
        },
        Content::Missing if entry.stamp.is_none() || path.is_dir() => Side::Absent,
        Content::Missing | Content::Opaque => Side::Opaque { stamp: entry.stamp, from_git: false },
    }
}

/// Fichier absent de la photo : identique à celui du commit. `disk` : son chemin, si c'est l'état
/// actuel qu'on lit.
fn git_side(blob: Blob, disk: Option<&Path>) -> Side {
    match blob {
        // Ni dans le commit ni signalé par git, mais sur le disque : ignoré depuis.
        Blob::Absent => disk.map_or(Side::Absent, disk_side),
        Blob::Bytes(bytes) if !diff::is_binary(&bytes) && !bytes.starts_with(LFS_POINTER) => Side::Text { bytes, from_git: true },
        Blob::TooBig | Blob::Bytes(_) => Side::Opaque { stamp: disk.and_then(file_stamp), from_git: true },
    }
}

fn same_lines(a: &[u8], b: &[u8]) -> bool {
    let norm = |x: &[u8]| String::from_utf8_lossy(x).replace("\r\n", "\n");
    norm(a) == norm(b)
}

/// `same_head` : les deux photos ont le même commit.
fn unchanged(before: &Side, after: &Side, same_head: bool) -> bool {
    match (before, after) {
        (Side::Absent, Side::Absent) => true,
        (Side::Opaque { stamp: Some(a), .. }, Side::Opaque { stamp: Some(b), .. }) => a == b,
        (Side::Text { bytes: a, from_git: ga }, Side::Text { bytes: b, from_git: gb }) => {
            // git peut garder d'autres fins de ligne que le disque (`core.autocrlf`) : fichier
            // déjà modifié, puis commité tel quel. À commit égal, c'est git qui dit le fichier
            // modifié, fins de ligne comprises.
            a == b || (!same_head && (*ga || *gb) && same_lines(a, b))
        }
        _ => false,
    }
}

/// Fichiers qui diffèrent entre la photo `start` et la photo `end` (`None` : l'état actuel).
fn compare(app_dir: &Path, session_id: &str, start: &Photo, end: Option<&Photo>) -> Result<Vec<Delta>, String> {
    compare_only(app_dir, session_id, start, end, |_| true)
}

/// [`compare`], pour les seuls fichiers `wanted` (chemins relatifs au dépôt).
fn compare_only(app_dir: &Path, session_id: &str, start: &Photo, end: Option<&Photo>, wanted: impl Fn(&str) -> bool) -> Result<Vec<Delta>, String> {
    let repo = &start.repo;
    if !repo.join(".git").exists() {
        return Err(ui_err("changes.repoGone", json!({ "path": repo })));
    }
    let live = end.is_none();
    let now;
    let end = match end {
        Some(photo) => photo,
        None => {
            now = turn_photo::look_at(repo.clone())?;
            &now
        }
    };
    let same_head = start.head == end.head;
    let check_commits = || -> Result<(), String> {
        let other = end.head.as_ref().filter(|_| !same_head);
        for commit in start.head.iter().chain(other) {
            if !git::has_commit(repo, commit)? {
                return Err(ui_err("changes.commitGone", json!({ "commit": commit.get(..7).unwrap_or(commit) })));
            }
        }
        Ok(())
    };

    let mut paths: BTreeSet<String> = start.files.keys().chain(end.files.keys()).cloned().collect();
    if !same_head {
        check_commits()?;
        paths.extend(git::paths_since(repo, start.head.as_deref(), end.head.as_deref())?);
    }
    // Même copie des deux côtés : inutile de la relire. Un `/` final est un dépôt imbriqué.
    let same_entry = |p: &String| match (start.files.get(p), end.files.get(p)) {
        (Some(a), Some(b)) if !live => a.content == b.content && (matches!(a.content, Content::Kept(_)) || a.stamp == b.stamp),
        _ => false,
    };
    paths.retain(|p| !p.ends_with('/') && wanted(p) && !same_entry(p));

    // Fichiers à lire dans git, pour chaque côté.
    let missing = |photo: &Photo| -> Vec<String> { paths.iter().filter(|p| photo.head.is_some() && !photo.files.contains_key(*p)).cloned().collect() };
    let (before, after) = (missing(start), missing(end));
    if same_head && !(before.is_empty() && after.is_empty()) {
        check_commits()?;
    }
    let of = |photo: &'_ Photo| photo.head.clone().unwrap_or_default();
    let (start_head, end_head) = (of(start), of(end));
    let wanted: Vec<(&str, &str)> =
        before.iter().map(|p| (start_head.as_str(), p.as_str())).chain(after.iter().map(|p| (end_head.as_str(), p.as_str()))).collect();
    let mut blobs = git::blobs(repo, &wanted, turn_photo::MAX_CONTENT_BYTES)?;
    let mut after: HashMap<String, Blob> = after.iter().cloned().zip(blobs.split_off(before.len())).collect();
    let mut before: HashMap<String, Blob> = before.iter().cloned().zip(blobs).collect();

    let mut out = Vec::new();
    for path in paths {
        let full = repo.join(&path);
        let side = |photo: &Photo, blobs: &mut HashMap<String, Blob>, live: bool| match photo.files.get(&path) {
            Some(_) if live => disk_side(&full),
            Some(entry) => photo_side(app_dir, session_id, &full, entry),
            None => git_side(blobs.remove(&path).unwrap_or(Blob::Absent), live.then_some(full.as_path())),
        };
        let (before, after) = (side(start, &mut before, false), side(end, &mut after, live));
        if !unchanged(&before, &after, same_head) {
            out.push(Delta { path, before, after, heads: [start.head.clone(), end.head.clone()], live });
        }
    }
    Ok(out)
}

/// Fichier binaire du disque, encore tel qu'à la photo.
fn untouched(disk: &Path, stamp: Stamp) -> bool {
    stamp.is_some() && file_stamp(disk) == stamp
}

impl Delta {
    /// Les deux versions peuvent être données à un outil externe : le contenu d'un binaire n'est
    /// pas gardé dans les photos, il faut le retrouver dans git ou sur le disque.
    fn openable(&self, repo: &Path) -> bool {
        let known = |side: &Side| match side {
            Side::Absent => false,
            Side::Text { .. } => true,
            Side::Opaque { stamp, from_git } => *from_git || untouched(&repo.join(&self.path), *stamp),
        };
        // Supprimé : rien à ouvrir en face, même si « après » est l'état actuel.
        !matches!(self.after, Side::Absent) && known(&self.before) && (self.live || known(&self.after))
    }

    /// Contenu d'une des deux versions, comme sur le disque.
    fn bytes(&self, repo: &Path, side: &Side, head: &Option<String>) -> Result<Vec<u8>, String> {
        let gone = || ui_err("vcs.noBaseFile", json!({ "path": self.path }));
        let disk = repo.join(&self.path);
        match side {
            Side::Text { from_git: true, .. } | Side::Opaque { from_git: true, .. } => git::file_at(repo, head.as_deref().ok_or_else(gone)?, &self.path),
            Side::Text { bytes, .. } => Ok(bytes.clone()),
            Side::Opaque { stamp, .. } if untouched(&disk, *stamp) => std::fs::read(&disk).map_err(|_| gone()),
            _ => Err(gone()),
        }
    }

    /// Fichiers « avant » et « après » pour un outil externe, écrits dans `dir`. « Après » est le
    /// fichier du projet s'il a encore ce contenu.
    fn write_sides(&self, repo: &Path, dir: &Path) -> Result<[PathBuf; 2], String> {
        let old = self.bytes(repo, &self.before, &self.heads[0])?;
        let old = vcs::write_base(&dir.join(vcs::base_name(&self.path, "start")), &old)?;
        let disk = repo.join(&self.path);
        if self.live {
            return Ok([old, disk]);
        }
        let new = self.bytes(repo, &self.after, &self.heads[1])?;
        if std::fs::read(&disk).is_ok_and(|now| now == new) {
            return Ok([old, disk]);
        }
        Ok([old, vcs::write_base(&dir.join(vcs::base_name(&self.path, "end")), &new)?])
    }

    /// Le diff montre tout ce qui a changé, sauf des blancs. Il est calculé sur du texte décodé : dans
    /// un fichier qui n'est pas en UTF-8 (Windows-1252…), `é` devenu `è` n'y apparaît pas.
    fn diff_is_faithful(&self) -> bool {
        let (Side::Text { bytes: a, .. }, Side::Text { bytes: b, .. }) = (&self.before, &self.after) else { return false };
        let ink = |x: &[u8]| x.iter().copied().filter(|c| !c.is_ascii_whitespace()).collect::<Vec<u8>>();
        (std::str::from_utf8(a).is_ok() && std::str::from_utf8(b).is_ok()) || ink(a) == ink(b)
    }

    /// Les deux contenus, ou `None` si l'un d'eux est inconnu.
    fn texts(&self) -> Option<[String; 2]> {
        let text = |side: &Side| match side {
            Side::Absent => Some(String::new()),
            Side::Opaque { .. } => None,
            Side::Text { bytes, .. } => Some(String::from_utf8_lossy(bytes).into_owned()),
        };
        Some([text(&self.before)?, text(&self.after)?])
    }

    /// Début du contenu, pour [`triage::triage`].
    fn head(&self) -> String {
        match (&self.after, &self.before) {
            (Side::Text { bytes, .. }, _) | (Side::Absent, Side::Text { bytes, .. }) => triage::head(bytes),
            _ => String::new(),
        }
    }

    /// `shown` : chemin à afficher. `ignore_ws` / `full` : voir [`crate::vcs::files_view`].
    fn into_diff(self, shown: String, ignore_ws: bool, full: &[String]) -> FileDiff {
        let status = match (&self.before, &self.after) {
            (Side::Absent, _) => Status::Added,
            (_, Side::Absent) => Status::Deleted,
            _ => Status::Modified,
        };
        let mut out = FileDiff { path: shown, status, binary: false, diff: None, view: None, ws_only: false, external_diff: false };
        let Some([old, new]) = self.texts() else {
            out.binary = true;
            return out;
        };
        let raw = match status {
            Status::Added => diff::added(&out.path, &new),
            Status::Deleted => diff::deleted(&out.path, &old),
            Status::Modified => diff::unified(&out.path, &old, &new, false),
        };
        if ignore_ws || !full.is_empty() {
            let mut view = raw.clone();
            if status == Status::Modified {
                if ignore_ws {
                    view = diff::unified(&out.path, &old, &new, true);
                    // Y compris les seules fins de ligne, que le diff brut ne montre pas.
                    out.ws_only = !diff::has_hunks(&view);
                }
                if full.contains(&out.path) {
                    view = diff::expand_full(&out.path, &view, &new);
                }
            }
            out.view = Some(view);
        }
        out.diff = Some(raw);
        out
    }
}

/// Temps du tour `i` : jusqu'au début du suivant.
fn span(turns: &[Turn], i: usize) -> Range<u64> {
    turns[i].started_at..turns.get(i + 1).map_or(u64::MAX, |t| t.started_at)
}

/// Temps où chercher la demande du tour `i`.
fn prompt_span(turns: &[Turn], i: usize) -> Range<u64> {
    let during = span(turns, i);
    let margin = if i == 0 { FIRST_PROMPT_MARGIN_MS } else { 0 };
    during.start.saturating_sub(margin)..during.end
}

/// Photos de début et de fin du tour `i` (fin `None` : l'état actuel).
fn bounds(turns: &[Turn], i: usize) -> Result<(&Photo, Option<&Photo>), String> {
    let turn = &turns[i];
    match (&turn.start, &turn.end) {
        (Some(start), Some(end)) => Ok((start, Some(end))),
        (Some(start), None) if i + 1 == turns.len() => Ok((start, None)),
        _ => Err(ui_err("changes.noPhoto", json!({}))),
    }
}

/// Fichiers changés, avant leur mise en forme.
#[derive(Default)]
struct Found {
    /// Voir [`Changes`].
    root: Option<PathBuf>,
    gone: Vec<PathBuf>,
    /// Avec la racine du dépôt de chacun.
    deltas: Vec<(PathBuf, Delta)>,
    /// Temps couvert.
    during: Range<u64>,
}

impl Found {
    /// Chemin affiché d'un fichier de `repo`.
    fn shown(&self, repo: &Path, path: &str) -> String {
        let key = |p: &Path| path_key(&p.to_string_lossy());
        if self.root.as_deref().is_some_and(|root| key(root) == key(repo)) {
            return path.to_string();
        }
        repo.join(path).to_string_lossy().replace('\\', "/")
    }
}

/// Voir [`files`].
fn find(app_dir: &Path, session_id: &str, turn: Option<u64>) -> Result<Found, String> {
    let turns = turn_photo::turns(app_dir, session_id);
    let with_repo = |repo: &Path, deltas: Vec<Delta>| deltas.into_iter().map(|d| (repo.to_path_buf(), d)).collect::<Vec<_>>();
    if let Some(id) = turn {
        let i = turns.iter().position(|t| t.started_at == id).ok_or_else(|| ui_err("changes.noPhoto", json!({})))?;
        let (start, end) = bounds(&turns, i)?;
        let deltas = with_repo(&start.repo, compare(app_dir, session_id, start, end)?);
        return Ok(Found { root: Some(start.repo.clone()), gone: Vec::new(), deltas, during: span(&turns, i) });
    }

    let starts: Vec<(u64, &Photo)> = turns.iter().filter_map(|t| Some((t.started_at, t.start.as_ref()?))).collect();
    let (Some((since, _)), Some((_, last))) = (starts.first(), starts.last()) else { return Ok(Found::default()) };
    let root = &last.repo;
    let mut out = Found { root: Some(root.clone()), during: *since..u64::MAX, ..Default::default() };
    // Première photo de chaque dépôt.
    let mut seen: HashSet<String> = HashSet::new();
    for (_, start) in &starts {
        if !seen.insert(path_key(&start.repo.to_string_lossy())) {
            continue;
        }
        let current = path_key(&start.repo.to_string_lossy()) == path_key(&root.to_string_lossy());
        if !current && !start.repo.join(".git").exists() {
            out.gone.push(start.repo.clone());
            continue;
        }
        out.deltas.extend(with_repo(&start.repo, compare(app_dir, session_id, start, None)?));
    }
    Ok(out)
}

/// Fichiers changés par la conversation, ou pendant le tour `turn` ([`TurnInfo::id`]).
/// `transcript` : son `.jsonl`, pour l'origine des fichiers. `tools` : outils de diff du projet.
pub fn files(
    app_dir: &Path,
    session_id: &str,
    transcript: Option<&Path>,
    turn: Option<u64>,
    ignore_ws: bool,
    full: &[String],
    tools: &[ExternalDiffTool],
) -> Result<Changes, String> {
    let mut found = find(app_dir, session_id, turn)?;
    let deltas = std::mem::take(&mut found.deltas);
    let edited = transcript.map(|t| crate::checks::turn::edited(t, found.during.clone())).unwrap_or_default();
    let edited: HashSet<String> = edited.iter().map(|p| path_key(&p.to_string_lossy())).collect();
    let marks = turn.is_none().then(|| Marks::load(app_dir, session_id));
    let mut by_repo: HashMap<&Path, Vec<&str>> = HashMap::new();
    for (repo, d) in &deltas {
        by_repo.entry(repo).or_default().push(&d.path);
    }
    // Attributs illisibles : dans le doute, rien n'est généré.
    let generated: HashMap<PathBuf, HashMap<String, bool>> =
        by_repo.into_iter().map(|(repo, paths)| (repo.to_path_buf(), git::flags(repo, "linguist-generated", &paths).unwrap_or_default())).collect();
    let changed = |(repo, d): (PathBuf, Delta)| {
        let disk = repo.join(&d.path);
        let origin = if edited.contains(&path_key(&disk.to_string_lossy())) { Origin::Tools } else { Origin::Uncertain };
        let openable = tool_for(tools, &d.path).is_some() && d.openable(&repo);
        let shown = found.shown(&repo, &d.path);
        let (path, head, faithful) = (d.path.clone(), d.head(), d.diff_is_faithful());
        let mut file = d.into_diff(shown, ignore_ws, full);
        file.external_diff = openable;
        // Un diff sans bloc : seules les fins de ligne ont changé.
        let whitespace_only = faithful
            && file.diff.as_deref().is_some_and(|raw| triage::whitespace_only(file.status, raw) || (file.status == Status::Modified && !diff::has_hunks(raw)));
        let generated = generated.get(&repo).and_then(|flags| flags.get(&path)).copied();
        let (kind, folded) = triage::triage(&Facts { path: &path, head: &head, generated, whitespace_only });
        let out = ChangedFile { file, origin, fingerprint: None, read: None, folded };
        let out = match &marks {
            Some(marks) => out.readable(marks, &disk),
            None => out,
        };
        (kind, out)
    };
    let files = in_reading_order(deltas.into_iter().map(changed).collect());
    Ok(Changes { root: found.root, files, gone: found.gone })
}

/// Dossier des fichiers « avant » et « après » de `path` (chemin complet). Un par étendue et par
/// fichier : deux diffs ouverts ne s'écrasent pas, même pour deux fichiers de même nom.
fn sides_dir(session_id: &str, turn: Option<u64>, path: &Path) -> PathBuf {
    let hash: String = Sha256::digest(path_key(&path.to_string_lossy())).iter().take(6).map(|b| format!("{b:02x}")).collect();
    external::changes_dir(session_id).join(turn.map_or_else(|| "all".to_string(), |t| t.to_string())).join(hash)
}

/// Ouvre le diff de `file` (chemin affiché par [`files`]) avec l'outil externe du projet, lancé
/// dans `project_dir`.
fn open_external(app_dir: &Path, session_id: &str, turn: Option<u64>, file: &str, tools: &[ExternalDiffTool], project_dir: &Path) -> Result<(), String> {
    let found = find(app_dir, session_id, turn)?;
    let missing = || ui_err("vcs.noBaseFile", json!({ "path": file }));
    let (repo, delta) = found.deltas.iter().find(|(repo, d)| found.shown(repo, &d.path) == file).ok_or_else(missing)?;
    let tool = tool_for(tools, &delta.path).ok_or_else(|| ui_err("vcs.noDiffTool", json!({ "path": file })))?;
    let dir = sides_dir(session_id, turn, &repo.join(&delta.path));
    let [old, new] = delta.write_sides(repo, &dir)?;
    external::open_files(tool, project_dir, &old, &new)
}

/// Début du contenu d'un fichier : celui du disque, ou l'ancien, lu dans son diff, s'il est supprimé.
fn p4_head(file: &FileDiff, disk: &Path) -> String {
    if file.binary {
        return String::new();
    }
    if file.status == Status::Deleted {
        let removed = file.diff.iter().flat_map(|d| d.lines().skip_while(|l| !l.starts_with("@@")).filter_map(|l| l.strip_prefix('-')));
        return removed.take(triage::HEAD_LINES).collect::<Vec<_>>().join("\n");
    }
    let mut bytes = Vec::new();
    let _ = std::fs::File::open(disk).and_then(|f| f.take(triage::HEAD_BYTES as u64).read_to_end(&mut bytes));
    triage::head(&bytes)
}

/// [`files`] en Perforce.
fn p4_files(app_dir: &Path, repo: &Repo, session_id: &str, transcript: Option<&Path>, ignore_ws: bool, full: &[String], tools: &[ExternalDiffTool]) -> Result<Changes, String> {
    let mut seen = HashSet::new();
    let edited = transcript.map(|t| crate::checks::turn::edited(t, 0..u64::MAX)).unwrap_or_default();
    let edited: Vec<String> = edited.iter().map(|p| p.to_string_lossy().into_owned()).filter(|p| seen.insert(path_key(p))).collect();
    let change = changelist::changelist_of(app_dir, session_id);
    let scope = Scope::Conversation { base: ticket::base_of(app_dir, session_id), edited };
    let marks = Marks::load(app_dir, session_id);
    let changed = |mut file: FileDiff| {
        let disk = repo.root.join(&file.path);
        let origin = if seen.contains(&path_key(&disk.to_string_lossy())) { Origin::Tools } else { Origin::Uncertain };
        file.external_diff = file.status == Status::Modified && tool_for(tools, &file.path).is_some();
        // Hors UTF-8, le diff décodé peut cacher un changement (voir `Delta::diff_is_faithful`).
        let whitespace_only = file.diff.as_deref().is_some_and(|raw| triage::whitespace_only(file.status, raw))
            && std::fs::read(&disk).is_ok_and(|bytes| std::str::from_utf8(&bytes).is_ok());
        let head = p4_head(&file, &disk);
        let (kind, folded) = triage::triage(&Facts { path: &file.path, head: &head, generated: None, whitespace_only });
        (kind, ChangedFile { file, origin, fingerprint: None, read: None, folded }.readable(&marks, &disk))
    };
    let files = in_reading_order(vcs::files_view(repo, change.as_deref(), &scope, ignore_ws, full)?.into_iter().map(changed).collect());
    Ok(Changes { root: Some(repo.root.clone()), files, gone: Vec::new() })
}

/// [`open_external`] en Perforce : depuis la photo de départ du ticket, sinon la version du dépôt.
fn p4_open_external(app_dir: &Path, repo: &Repo, session_id: &str, file: &str, tools: &[ExternalDiffTool], project_dir: &Path) -> Result<(), String> {
    crate::actions::validate_session_id(session_id)?;
    let tool = tool_for(tools, file).ok_or_else(|| ui_err("vcs.noDiffTool", json!({ "path": file })))?;
    let local = repo.root.join(file);
    let before = ticket::base_of(app_dir, session_id).and_then(|b| b.copy_of(&local.to_string_lossy()));
    external::open_in(tool, repo, project_dir, &sides_dir(session_id, None, &local), file, before.as_deref())
}

/// Raisons des changements de [`files`], par chemin affiché (voir changes_why.rs). Un bloc sans appel
/// d'outil d'édition a la demande du dernier tour qui l'a modifié, d'après les photos.
pub fn reasons(app_dir: &Path, session_id: &str, transcript: &Path, turn: Option<u64>) -> Result<HashMap<String, Vec<Block>>, String> {
    let mut found = find(app_dir, session_id, turn)?;
    let deltas = std::mem::take(&mut found.deltas);
    let story = Story::read(transcript, found.during.clone());
    // Par chemin complet.
    let mut asked: HashMap<String, (String, Asked)> = HashMap::new();
    for (repo, delta) in deltas {
        let (disk, shown) = (repo.join(&delta.path), found.shown(&repo, &delta.path));
        let Some([old, new]) = delta.texts() else { continue };
        let diff = delta.into_diff(shown.clone(), false, &[]).diff.unwrap_or_default();
        asked.insert(path_key(&disk.to_string_lossy()), (shown, Asked::new(&story, &disk, &old, &new, &diff)));
    }
    let turns = turn_photo::turns(app_dir, session_id);
    for i in (0..turns.len()).rev().filter(|i| turn.is_none_or(|id| turns[*i].started_at == id)) {
        if !asked.values().any(|(_, a)| a.is_open()) {
            break;
        }
        let request = story.request_in(&prompt_span(&turns, i));
        if turn.is_some() {
            asked.values_mut().for_each(|(_, a)| a.fill(None, request.as_ref()));
            break;
        }
        // Tour aux changements inconnus : il ne dit rien.
        let Ok((start, end)) = bounds(&turns, i) else { continue };
        let key = |path: &str| path_key(&start.repo.join(path).to_string_lossy());
        let open = |path: &str| asked.get(&key(path)).is_some_and(|(_, a)| a.is_open());
        for delta in compare_only(app_dir, session_id, start, end, open).unwrap_or_default() {
            if let (Some([old, new]), Some((_, a))) = (delta.texts(), asked.get_mut(&key(&delta.path))) {
                a.fill(Some(&Piece::new(&old, &new)), request.as_ref());
            }
        }
    }
    Ok(with_blocks(asked.into_values()))
}

fn with_blocks(asked: impl Iterator<Item = (String, Asked)>) -> HashMap<String, Vec<Block>> {
    asked.map(|(shown, a)| (shown, a.blocks())).filter(|(_, blocks)| !blocks.is_empty()).collect()
}

/// [`reasons`] en Perforce : sans photos, le tour d'un changement fait par le shell est inconnu.
fn p4_reasons(app_dir: &Path, repo: &Repo, session_id: &str, transcript: &Path) -> Result<HashMap<String, Vec<Block>>, String> {
    let story = Story::read(transcript, 0..u64::MAX);
    let ask = |ChangedFile { file, .. }: ChangedFile| {
        let (disk, diff) = (repo.root.join(&file.path), file.diff?);
        let new = if file.status == Status::Deleted { String::new() } else { String::from_utf8_lossy(&std::fs::read(&disk).ok()?).into_owned() };
        let old = why::old_text(&new, &diff);
        Some((file.path, Asked::new(&story, &disk, &old, &new, &diff)))
    };
    let files = p4_files(app_dir, repo, session_id, Some(transcript), false, &[], &[])?.files;
    Ok(with_blocks(files.into_iter().filter_map(ask)))
}

/// Ce que la liste des tours lit dans le `.jsonl`, avec l'heure de chaque élément.
#[derive(Default)]
struct Dialogue {
    /// Demandes de l'utilisateur, sur une ligne. Sans les commandes `/…` exécutées par Claude Code
    /// lui-même (`/model`, `/compact`…), reconnues à leur sortie.
    prompts: Vec<(u64, String)>,
    /// Numéros des lignes écrites par l'agent, sans ses sous-agents.
    replies: Vec<(u64, u32)>,
}

/// En-tête d'une ligne du `.jsonl` : le reste n'est pas décodé.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Head {
    r#type: Option<String>,
    timestamp: Option<String>,
    is_sidechain: Option<bool>,
}

fn dialogue(transcript: &Path) -> Dialogue {
    let mut out = Dialogue::default();
    let mut after_command = false;
    let Some(mut lines) = Lines::open(transcript) else { return out };
    while let Some((_, number, line)) = lines.next_line() {
        if line.contains("\"assistant\"")
            && let Ok(head) = serde_json::from_str::<Head>(line)
            && head.r#type.as_deref() == Some("assistant")
        {
            if head.is_sidechain != Some(true)
                && let Some(at) = head.timestamp.as_deref().and_then(crate::messages::iso_ms)
            {
                out.replies.push((at, number));
            }
            continue;
        }
        if !line.contains("\"user\"") {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let flag = |k: &str| v[k] == true;
        if v["type"] != "user" || flag("isMeta") || flag("isSidechain") || flag("isCompactSummary") {
            continue;
        }
        let raw = content_text(&v["message"]["content"]);
        let kind = classify_user(&raw);
        if matches!(kind, Some(UserKind::CommandOutput(_))) && after_command {
            out.prompts.pop();
        }
        after_command = false;
        let Some(at) = str_at(&v, "timestamp").and_then(crate::messages::iso_ms) else { continue };
        if let Some(text) = clean_prompt(&raw) {
            after_command = matches!(kind, Some(UserKind::Command(..)));
            out.prompts.push((at, text));
        }
    }
    out
}

/// Totaux des tours finis : leurs photos ne changent plus. Par dossier de l'app, conversation et
/// tour.
type StatsCache = HashMap<(PathBuf, String, u64), Stats>;
static FINISHED: LazyLock<Mutex<StatsCache>> = LazyLock::new(Mutex::default);

/// Modifications des outils d'édition, lues une seule fois, au premier tour qui en a besoin.
type Edits = OnceCell<Vec<(u64, String)>>;

/// `edits` : à partager entre les tours, calculés dans l'ordre.
fn stats(app_dir: &Path, session_id: &str, transcript: Option<&Path>, turns: &[Turn], i: usize, edits: &Edits) -> Result<Stats, String> {
    let (start, end) = bounds(turns, i)?;
    let key = (app_dir.to_path_buf(), session_id.to_string(), turns[i].started_at);
    if end.is_some()
        && let Some(known) = FINISHED.lock().unwrap().get(&key)
    {
        return Ok(*known);
    }
    let mut out = Stats { files: 0, added: 0, removed: 0, uncertain: 0 };
    let during = span(turns, i);
    let by_tools = |path: &Path| {
        let read = |t| crate::checks::turn::edits(t, during.start..u64::MAX).into_iter().map(|(at, p)| (at, path_key(&p.to_string_lossy()))).collect();
        let key = path_key(&path.to_string_lossy());
        edits.get_or_init(|| transcript.map(read).unwrap_or_default()).iter().any(|(at, p)| during.contains(at) && *p == key)
    };
    for delta in compare(app_dir, session_id, start, end)? {
        let path = delta.path.clone();
        out.files += 1;
        out.uncertain += usize::from(!by_tools(&start.repo.join(&path)));
        let file = delta.into_diff(path, false, &[]);
        let (added, removed) = file.diff.as_deref().map(diff::count).unwrap_or_default();
        out.added += added;
        out.removed += removed;
    }
    // Sans `.jsonl`, l'origine des fichiers n'est pas connue : à refaire.
    if end.is_some() && transcript.is_some() {
        FINISHED.lock().unwrap().insert(key, out);
    }
    Ok(out)
}

/// Tours de la conversation, dans l'ordre. Un tour dont les changements sont inconnus est listé
/// avec la raison.
pub fn turns(app_dir: &Path, session_id: &str, transcript: Option<&Path>) -> Vec<TurnInfo> {
    let turns = turn_photo::turns(app_dir, session_id);
    let Dialogue { prompts, replies } = transcript.map(dialogue).unwrap_or_default();
    let edits = Edits::new();
    let info = |i: usize| {
        let turn = &turns[i];
        let during = prompt_span(&turns, i);
        let prompt = prompts.iter().find(|(at, _)| during.contains(at));
        // Le tour suivant commence, pour l'app, à la fin de celui-ci.
        let next = turns.get(i + 1).map(|t| t.started_at);
        let (stats, error) = match stats(app_dir, session_id, transcript, &turns, i, &edits) {
            Ok(s) => (Some(s), None),
            Err(e) => (None, Some(e)),
        };
        let ended_at = turn.end.as_ref().map(|p| p.taken_at).into_iter().chain(next).min();
        let mut lines = replies.iter().filter(|(at, _)| during.contains(at) && ended_at.is_none_or(|end| *at <= end)).map(|(_, line)| *line);
        TurnInfo {
            id: turn.started_at,
            started_at: prompt.map(|(at, _)| *at).or(turn.start.as_ref().map(|p| p.taken_at)).unwrap_or(turn.started_at),
            ended_at,
            prompt: prompt.map(|(_, text)| crate::sessions::truncate(text, PROMPT_MAX_CHARS)),
            stats,
            error,
            reply_lines: lines.next().map(|first| (first, lines.next_back().unwrap_or(first))),
        }
    };
    (0..turns.len()).map(info).collect()
}

pub mod commands {
    use super::*;
    use tauri::{AppHandle, Manager};

    fn transcript(app: &AppHandle, session_id: &str) -> Option<PathBuf> {
        crate::actions::validate_session_id(session_id).ok()?;
        crate::conversation::locate(app.state::<crate::AppState>().scanner.root(), session_id, None)
    }

    /// Le dépôt du dossier `path`, s'il est en Perforce.
    fn p4_repo(app: &AppHandle, path: &str) -> Option<Repo> {
        Some(vcs::commands::repo(app, path)).filter(|r| r.kind == vcs::Kind::P4)
    }

    /// Voir [`files`] et [`p4_files`]. `path` : dossier de la conversation, pour les outils de diff
    /// de son projet. `turn` absent : toute la conversation ; ignoré en Perforce.
    #[tauri::command(async)]
    pub fn changes_files(app: AppHandle, session_id: String, path: String, turn: Option<u64>, ignore_ws: bool, full: Vec<String>) -> Result<Changes, String> {
        let app_dir = &app.state::<crate::AppState>().paths.app_dir;
        let tools = vcs::commands::diff_tools(&app, &path);
        let transcript = transcript(&app, &session_id);
        match p4_repo(&app, &path) {
            Some(repo) => p4_files(app_dir, &repo, &session_id, transcript.as_deref(), ignore_ws, &full, &tools),
            None => files(app_dir, &session_id, transcript.as_deref(), turn, ignore_ws, &full, &tools),
        }
    }

    /// Voir [`reasons`]. À part de `changes_files`, pour ne pas retarder le diff.
    #[tauri::command(async)]
    pub fn changes_reasons(app: AppHandle, session_id: String, path: String, turn: Option<u64>) -> Result<HashMap<String, Vec<Block>>, String> {
        let app_dir = &app.state::<crate::AppState>().paths.app_dir;
        let Some(transcript) = transcript(&app, &session_id) else { return Ok(HashMap::new()) };
        match p4_repo(&app, &path) {
            Some(repo) => p4_reasons(app_dir, &repo, &session_id, &transcript),
            None => reasons(app_dir, &session_id, &transcript, turn),
        }
    }

    /// Voir [`open_external`].
    #[tauri::command(async)]
    pub fn changes_open_external_diff(app: AppHandle, session_id: String, path: String, turn: Option<u64>, file: String) -> Result<(), String> {
        let app_dir = &app.state::<crate::AppState>().paths.app_dir;
        let tools = vcs::commands::diff_tools(&app, &path);
        match p4_repo(&app, &path) {
            Some(repo) => p4_open_external(app_dir, &repo, &session_id, &file, &tools, Path::new(&path)),
            None => open_external(app_dir, &session_id, turn, &file, &tools, Path::new(&path)),
        }
    }

    /// Encart « Hors changelist » : voir [`changelist::add_files`]. Sans effet hors Perforce.
    #[tauri::command(async)]
    pub fn changes_add_to_changelist(app: AppHandle, session_id: String, path: String, files: Vec<String>) -> Result<(), String> {
        let Some(repo) = p4_repo(&app, &path) else { return Ok(()) };
        let app_dir = &app.state::<crate::AppState>().paths.app_dir;
        let transcript = transcript(&app, &session_id).map(|t| t.to_string_lossy().into_owned());
        changelist::add_files(app_dir, &session_id, &path, &repo, transcript.as_deref(), &files)
    }

    /// Voir [`turns`].
    #[tauri::command(async)]
    pub fn changes_turns(app: AppHandle, session_id: String) -> Vec<TurnInfo> {
        let app_dir = &app.state::<crate::AppState>().paths.app_dir;
        turns(app_dir, &session_id, transcript(&app, &session_id).as_deref())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::turn_photo::{end, start};
    use std::fs;

    const ID: &str = "123e4567-e89b-12d3-a456-426614174000";

    struct Fixture {
        tmp: tempfile::TempDir,
        app: tempfile::TempDir,
    }

    fn git(dir: &Path, args: &[&str]) {
        let out = crate::vcs::run("git", args, dir, None).unwrap();
        assert!(out.ok, "git {args:?}: {}", out.raw());
    }

    impl Fixture {
        /// Dépôt `r` avec `a.ts`, `b.ts` et `c.ts`.
        fn new() -> Self {
            let f = Self { tmp: tempfile::tempdir().unwrap(), app: tempfile::tempdir().unwrap() };
            fs::create_dir(f.repo()).unwrap();
            git(&f.repo(), &["init", "-q", "-b", "main"]);
            for (k, v) in [("user.email", "t@t"), ("user.name", "t"), ("core.autocrlf", "false")] {
                git(&f.repo(), &["config", k, v]);
            }
            for name in ["a.ts", "b.ts", "c.ts"] {
                f.write(name, "un\ndeux\n");
            }
            f.commit();
            f
        }

        fn repo(&self) -> PathBuf {
            self.tmp.path().join("r")
        }

        fn write(&self, name: &str, text: &str) {
            fs::write(self.repo().join(name), text).unwrap();
        }

        fn commit(&self) {
            git(&self.repo(), &["add", "-A"]);
            git(&self.repo(), &["commit", "-q", "-m", "x"]);
        }

        fn transcript(&self) -> PathBuf {
            self.tmp.path().join(format!("{ID}.jsonl"))
        }

        fn turn(&self, at: u64, work: impl FnOnce()) {
            start(self.app.path(), ID, &self.repo(), at);
            work();
            end(self.app.path(), ID);
        }

        fn files(&self, turn: Option<u64>) -> Vec<ChangedFile> {
            files(self.app.path(), ID, Some(&self.transcript()), turn, false, &[], &[]).unwrap().files
        }

        /// `chemin:état:+ajouts-retraits` de chaque fichier.
        fn list(&self, turn: Option<u64>) -> Vec<String> {
            let line = |f: &ChangedFile| {
                let (a, r) = f.file.diff.as_deref().map(diff::count).unwrap_or_default();
                format!("{}:{:?}:+{a}-{r}", f.file.path, f.file.status)
            };
            self.files(turn).iter().map(line).collect()
        }
    }

    /// Ligne d'un appel d'outil, `s` secondes après 1970.
    fn edit_line(path: &Path, s: u32) -> String {
        json!({"type": "assistant", "timestamp": format!("1970-01-01T00:00:{s:02}.000Z"), "message": {"content": [{"type": "tool_use", "name": "Edit", "input": {"file_path": path}}]}}).to_string() + "\n"
    }

    fn user_line(text: &str, s: u32) -> String {
        json!({"type": "user", "timestamp": format!("1970-01-01T00:00:{s:02}.000Z"), "message": {"content": text}}).to_string() + "\n"
    }

    #[test]
    fn origin_from_tools_subagents_or_unknown() {
        let f = Fixture::new();
        let sub = f.transcript().with_extension("").join("subagents");
        fs::create_dir_all(&sub).unwrap();
        fs::write(f.transcript(), edit_line(&f.repo().join("a.ts"), 11)).unwrap();
        fs::write(sub.join("agent-1.jsonl"), edit_line(&f.repo().join("b.ts"), 12)).unwrap();
        f.turn(10_000, || ["a.ts", "b.ts", "c.ts", "new.ts"].iter().for_each(|n| f.write(n, "un\nDEUX\n")));
        // Au tour suivant, a.ts n'est changé que par le shell.
        f.turn(20_000, || f.write("a.ts", "un\ntrois\n"));
        let origins = |turn| f.files(turn).into_iter().map(|c| (c.file.path, c.origin)).collect::<Vec<_>>();
        let of = |p: &str, o| (p.to_string(), o);
        let all = [of("a.ts", Origin::Tools), of("b.ts", Origin::Tools), of("c.ts", Origin::Uncertain), of("new.ts", Origin::Uncertain)];
        assert_eq!(origins(None), all);
        assert_eq!(origins(Some(10_000)), all);
        assert_eq!(origins(Some(20_000)), [of("a.ts", Origin::Uncertain)]);
        let json = serde_json::to_value(&f.files(Some(20_000))[0]).unwrap();
        assert_eq!((json["path"].as_str(), json["origin"].as_str(), json["status"].as_str()), (Some("a.ts"), Some("uncertain"), Some("modified")));
    }

    fn said_line(text: &str, s: u32) -> String {
        json!({"type": "assistant", "timestamp": format!("1970-01-01T00:00:{s:02}.000Z"), "message": {"content": [{"type": "text", "text": text}]}}).to_string() + "\n"
    }

    fn replace_line(path: &Path, old: &str, new: &str, s: u32) -> String {
        let input = json!({"file_path": path, "old_string": old, "new_string": new});
        json!({"type": "assistant", "timestamp": format!("1970-01-01T00:00:{s:02}.000Z"), "message": {"content": [{"type": "tool_use", "id": format!("t{s}"), "name": "Edit", "input": input}]}}).to_string() + "\n"
    }

    /// `fichier: demande / texte de l'agent | …` de chaque bloc.
    fn whys(f: &Fixture, turn: Option<u64>) -> Vec<String> {
        let mut all: Vec<_> = reasons(f.app.path(), ID, &f.transcript(), turn).unwrap().into_iter().collect();
        all.sort_by(|a, b| a.0.cmp(&b.0));
        let of = |r: &why::Reason| format!("{} / {}", r.request.as_ref().map_or("-", |q| &q.text), r.said.as_deref().unwrap_or("-"));
        all.iter().flat_map(|(path, blocks)| blocks.iter().map(move |b| format!("{path}: {}", b.reasons.iter().map(of).collect::<Vec<_>>().join(" | ")))).collect()
    }

    #[test]
    fn why_from_calls_then_from_the_turn() {
        let f = Fixture::new();
        let (a, sep) = (f.repo().join("a.ts"), "x\n".repeat(10));
        let text = |first: &str, last: &str| format!("{first}\n{sep}{last}\n");
        f.write("a.ts", &text("premier", "dernier"));
        f.commit();
        let lines = [
            user_line("Change le début", 11),
            said_line("Je renomme.", 12),
            replace_line(&a, "premier", "première version", 13),
            user_line("Change la fin", 21),
            said_line("Par le shell.", 22),
            user_line("Encore le début", 31),
            replace_line(&a, "première version", "seconde version", 32),
            user_line("[Review] Un reviewer a relu ton travail", 41),
        ];
        fs::write(f.transcript(), lines.concat()).unwrap();
        f.turn(10_000, || f.write("a.ts", &text("première version", "dernier")));
        f.turn(20_000, || f.write("a.ts", &text("première version", "par le shell")));
        f.turn(30_000, || f.write("a.ts", &text("seconde version", "par le shell")));
        // Tour ouvert par l'app, puis modification entre deux tours : aucune raison à montrer.
        f.turn(40_000, || f.write("b.ts", "écrit pendant la review\n"));
        f.write("c.ts", "écrit par l'utilisateur\n");
        // Le shell n'a que la demande de son tour ; le bloc modifié deux fois a ses deux appels.
        assert_eq!(whys(&f, None), ["a.ts: Encore le début / - | Change le début / Je renomme.", "a.ts: Change la fin / -"]);
        assert_eq!(whys(&f, Some(10_000)), ["a.ts: Change le début / Je renomme."]);
        assert_eq!(whys(&f, Some(20_000)), ["a.ts: Change la fin / -"]);
        assert!(whys(&f, Some(40_000)).is_empty());
        let json = serde_json::to_value(reasons(f.app.path(), ID, &f.transcript(), Some(10_000)).unwrap()).unwrap();
        assert_eq!(
            json,
            json!({"a.ts": [{"old": [1, 1], "new": [1, 1], "reasons": [{"request": {"text": "Change le début", "handoff": false}, "said": "Je renomme.", "subagent": false, "place": {"line": 1, "uuid": null}}]}]})
        );
    }

    #[test]
    fn already_dirty_file_shows_only_the_turn() {
        let f = Fixture::new();
        f.write("a.ts", "un\ndeux\navant\n");
        f.write("b.ts", "avant\n");
        f.write("new.ts", "avant\n");
        fs::remove_file(f.repo().join("c.ts")).unwrap();
        f.turn(1, || {
            f.write("a.ts", "un\ndeux\navant\npendant\n");
            fs::remove_file(f.repo().join("new.ts")).unwrap();
        });
        assert_eq!(f.list(Some(1)), ["a.ts:Modified:+1-0", "new.ts:Deleted:+0-1"]);
        assert_eq!(f.list(None), f.list(Some(1)));
    }

    #[test]
    fn commit_during_the_turn() {
        let f = Fixture::new();
        f.write("b.ts", "déjà modifié\n");
        f.write("new.ts", "déjà là\r\n");
        // Commité avec d'autres fins de ligne : inchangé quand même.
        git(&f.repo(), &["config", "core.autocrlf", "input"]);
        f.turn(1, || {
            f.write("a.ts", "un\n");
            f.write("été 1.ts", "x\n");
            f.commit();
        });
        assert_eq!(f.list(Some(1)), ["a.ts:Modified:+0-1", "été 1.ts:Added:+1-0"]);
        assert_eq!(f.list(None), f.list(Some(1)));
    }

    #[test]
    fn two_turns_on_one_file_then_back_to_the_start() {
        let f = Fixture::new();
        f.turn(1, || f.write("a.ts", "un\ndeux\ntrois\n"));
        f.turn(2, || f.write("a.ts", "un\ndeux\ntrois\nquatre\n"));
        assert_eq!(f.list(Some(1)), ["a.ts:Modified:+1-0"]);
        assert_eq!(f.list(Some(2)), ["a.ts:Modified:+1-0"]);
        assert_eq!(f.list(None), ["a.ts:Modified:+2-0"]);
        // Modifié entre deux tours : dans la conversation, dans aucun tour.
        f.write("b.ts", "entre\n");
        f.turn(3, || f.write("a.ts", "un\ndeux\n"));
        assert_eq!(f.list(Some(3)), ["a.ts:Modified:+0-2"]);
        assert_eq!(f.list(None), ["b.ts:Modified:+1-2"]);
    }

    #[test]
    fn turn_in_progress_reads_the_disk() {
        let f = Fixture::new();
        start(f.app.path(), ID, &f.repo(), 1);
        f.write("a.ts", "un\n");
        assert_eq!(f.list(Some(1)), ["a.ts:Modified:+0-1"]);
        let infos = turns(f.app.path(), ID, None);
        assert_eq!((infos[0].ended_at, infos[0].stats.unwrap().removed), (None, 1));
        // Pas gardé en mémoire : le tour continue.
        f.write("a.ts", "");
        assert_eq!(turns(f.app.path(), ID, None)[0].stats.unwrap().removed, 2);
    }

    #[test]
    fn binary_has_no_diff() {
        let f = Fixture::new();
        fs::write(f.repo().join("old.bin"), b"\0avant").unwrap();
        f.turn(1, || fs::write(f.repo().join("i.png"), b"\0x").unwrap());
        let got = f.files(None);
        assert_eq!(got.len(), 1);
        assert!(got[0].file.path == "i.png" && got[0].file.binary && got[0].file.diff.is_none());
        // Binaire déjà là, commité tel quel : toujours inchangé.
        f.commit();
        assert_eq!(f.list(None), ["i.png:Added:+0-0"]);
    }

    #[test]
    fn finished_turn_knows_files_committed_or_ignored_meanwhile() {
        let f = Fixture::new();
        f.write("note.txt", "a\n");
        fs::write(f.repo().join("old.bin"), b"\0avant").unwrap();
        // Ignoré pendant le tour, mais toujours là.
        f.turn(1, || f.write(".gitignore", "note.txt\n"));
        // Binaire déjà modifié, commité tel quel.
        f.turn(2, || f.commit());
        f.turn(3, || ());
        assert_eq!(f.list(Some(1)), [".gitignore:Added:+1-0"]);
        assert!(f.list(Some(2)).is_empty());
        assert_eq!(f.list(None), [".gitignore:Added:+1-0"]);
    }

    #[test]
    fn reading_order_and_folds() {
        let f = Fixture::new();
        f.write("ws.ts", "un\n  deux\n");
        f.write("eol.ts", "un\ndeux\n");
        f.write("gen.ts", "// @generated\nun\n");
        f.write(".gitattributes", "out/** linguist-generated\nout/keep.ts -linguist-generated\n");
        f.commit();
        f.turn(1, || {
            fs::create_dir_all(f.repo().join("out")).unwrap();
            for name in ["Cargo.lock", "README.md", "a.test.ts", "Z.ts", "b.ts", "latest.ts", "out/été.ts", "out/keep.ts"] {
                f.write(name, "x\n");
            }
            f.write("ws.ts", "un\n\tdeux\n");
            f.write("eol.ts", "un\r\ndeux\r\n");
            fs::remove_file(f.repo().join("gen.ts")).unwrap();
        });
        let want = [
            ("b.ts", None),
            ("eol.ts", Some(Fold::Whitespace)),
            ("gen.ts", Some(Fold::Generated)),
            ("latest.ts", None),
            ("out/keep.ts", None),
            ("out/été.ts", Some(Fold::Generated)),
            ("ws.ts", Some(Fold::Whitespace)),
            ("Z.ts", None),
            ("a.test.ts", None),
            ("Cargo.lock", Some(Fold::Lock)),
            ("README.md", None),
        ];
        // Pareil quel que soit l'affichage, et pour un tour.
        for (turn, ignore_ws) in [(None, false), (None, true), (Some(1), false)] {
            let got = files(f.app.path(), ID, None, turn, ignore_ws, &[], &[]).unwrap().files;
            assert_eq!(got.iter().map(|c| (c.file.path.as_str(), c.folded)).collect::<Vec<_>>(), want);
        }
        // Les fichiers repliés comptent dans les totaux.
        assert_eq!(turns(f.app.path(), ID, None)[0].stats.unwrap().files, want.len());
        assert_eq!(serde_json::to_value(&f.files(None)[1]).unwrap()["folded"], "whitespace");
    }

    #[test]
    fn change_hidden_by_decoding_is_not_whitespace() {
        let f = Fixture::new();
        let write = |name: &str, bytes: &[u8]| fs::write(f.repo().join(name), bytes).unwrap();
        for name in ["accent.cpp", "both.cpp", "eol.cpp", "ws.cpp"] {
            write(name, b"// \xE9\nun\n");
        }
        f.commit();
        f.turn(1, || {
            write("accent.cpp", b"// \xE8\nun\n");
            write("both.cpp", b"// \xE8\n  un\n");
            write("eol.cpp", b"// \xE9\r\nun\r\n");
            write("ws.cpp", b"// \xE9\n  un\n");
        });
        let folds = f.files(None).into_iter().map(|c| (c.file.path, c.folded)).collect::<Vec<_>>();
        let of = |p: &str, fold| (p.to_string(), fold);
        let ws = Some(Fold::Whitespace);
        assert_eq!(folds, [of("accent.cpp", None), of("both.cpp", None), of("eol.cpp", ws), of("ws.cpp", ws)]);
    }

    #[test]
    fn view_options() {
        let f = Fixture::new();
        f.turn(1, || {
            f.write("a.ts", "un\n\n  deux\n");
            f.write("b.ts", "un\n  deux\ntrois\n");
        });
        let got = files(f.app.path(), ID, None, None, true, &["b.ts".to_string()], &[]).unwrap().files;
        let (a, b) = (&got[0].file, &got[1].file);
        assert!(a.ws_only && diff::has_hunks(a.diff.as_deref().unwrap()) && !diff::has_hunks(a.view.as_deref().unwrap()));
        assert!(!b.ws_only);
        assert_eq!(b.view.as_deref(), Some("--- a/b.ts\n+++ b/b.ts\n@@ -1,2 +1,3 @@\n un\n   deux\n+trois\n"));
        assert_eq!(diff::count(b.diff.as_deref().unwrap()), (2, 1));
    }

    impl Fixture {
        /// Coche un fichier tel qu'affiché.
        fn mark(&self, path: &str) {
            let shown = self.files(None).into_iter().find(|c| c.file.path == path).unwrap();
            let full = self.repo().join(path).to_string_lossy().replace('\\', "/");
            crate::changes_read::set(self.app.path(), ID, &full, shown.fingerprint).unwrap();
        }

        /// Un fichier est-il lu ? `None` : jamais lu ; `Some(false)` : modifié depuis.
        fn read(&self, path: &str) -> Option<bool> {
            let c = self.files(None).into_iter().find(|c| c.file.path == path).unwrap();
            c.read.map(|r| Some(r) == c.fingerprint)
        }
    }

    #[test]
    fn read_until_its_diff_changes() {
        let f = Fixture::new();
        f.turn(1, || {
            f.write("a.ts", "un\n");
            f.write("b.ts", "un\n");
            fs::write(f.repo().join("i.png"), b"\0x").unwrap();
        });
        assert_eq!(f.read("a.ts"), None);
        ["a.ts", "b.ts", "i.png"].iter().for_each(|p| f.mark(p));
        // Un autre tour, qui commite tout et ne change que b.ts et l'image. Relu depuis le disque,
        // comme après un redémarrage.
        f.turn(2, || {
            f.write("b.ts", "un\ntrois\n");
            fs::write(f.repo().join("i.png"), b"\0autre").unwrap();
            f.commit();
        });
        assert_eq!([f.read("a.ts"), f.read("b.ts"), f.read("i.png")], [Some(true), Some(false), Some(false)]);
        // Relu, puis décoché.
        f.mark("b.ts");
        assert_eq!(f.read("b.ts"), Some(true));
        crate::changes_read::set(f.app.path(), ID, &f.repo().join("a.ts").to_string_lossy(), None).unwrap();
        assert_eq!([f.read("a.ts"), f.read("b.ts")], [None, Some(true)]);
        // Pas de case pour un tour.
        assert!(f.files(Some(1)).iter().all(|c| c.fingerprint.is_none() && c.read.is_none()));
        // Supprimé avec les photos.
        turn_photo::remove(f.app.path(), ID);
        assert!(Marks::load(f.app.path(), ID).of(&f.repo().join("b.ts")).is_none());
    }

    #[test]
    fn view_options_keep_files_read() {
        let f = Fixture::new();
        f.turn(1, || f.write("a.ts", "un\n  deux\ntrois\n"));
        f.mark("a.ts");
        for (ignore_ws, full) in [(true, vec![]), (false, vec!["a.ts".to_string()]), (true, vec!["a.ts".to_string()])] {
            let got = files(f.app.path(), ID, None, None, ignore_ws, &full, &[]).unwrap().files.remove(0);
            assert!(got.file.view.is_some() && got.read.is_some() && got.read == got.fingerprint);
        }
        // Un changement de blancs seuls compte, même s'ils sont ignorés à l'affichage.
        f.write("a.ts", "un\n    deux\ntrois\n");
        let got = files(f.app.path(), ID, None, None, true, &[], &[]).unwrap().files.remove(0);
        assert!(got.read.is_some() && got.read != got.fingerprint);
    }

    #[test]
    fn conversation_moved_to_a_worktree() {
        let f = Fixture::new();
        f.turn(1, || f.write("a.ts", "un\n"));
        let wt = f.repo().join(".claude").join("worktrees").join("w");
        git(&f.repo(), &["worktree", "add", "-q", "-b", "w", wt.to_str().unwrap()]);
        start(f.app.path(), ID, &wt, 2);
        fs::write(wt.join("b.ts"), "un\n").unwrap();
        fs::write(f.transcript(), edit_line(&wt.join("b.ts"), 0)).unwrap();
        end(f.app.path(), ID);
        assert_eq!(f.list(Some(2)), ["b.ts:Modified:+0-1"]);
        let all = files(f.app.path(), ID, Some(&f.transcript()), None, false, &[], &[]).unwrap();
        assert_eq!(all.root.as_deref(), Some(wt.as_path()));
        let main = f.repo().join("a.ts").to_string_lossy().replace('\\', "/");
        assert_eq!(all.files.iter().map(|c| c.file.path.clone()).collect::<Vec<_>>(), ["b.ts".to_string(), main]);
        // Revenue au dépôt principal, worktree supprimé.
        f.turn(3, || ());
        fs::remove_dir_all(&wt).unwrap();
        let all = files(f.app.path(), ID, None, None, false, &[], &[]).unwrap();
        assert_eq!((all.files.len(), all.gone), (1, vec![wt]));
        assert!(files(f.app.path(), ID, None, Some(2), false, &[], &[]).unwrap_err().contains("changes.repoGone"));
    }

    #[test]
    fn start_commit_gone() {
        let f = Fixture::new();
        f.turn(1, || f.write("a.ts", "un\n"));
        f.commit();
        // Historique réécrit, puis nettoyé.
        git(&f.repo(), &["checkout", "-q", "--orphan", "neuf"]);
        git(&f.repo(), &["commit", "-q", "-m", "neuf"]);
        git(&f.repo(), &["branch", "-D", "main"]);
        git(&f.repo(), &["reflog", "expire", "--expire=now", "--all"]);
        git(&f.repo(), &["gc", "-q", "--prune=now"]);
        for turn in [None, Some(1)] {
            let err = files(f.app.path(), ID, None, turn, false, &[], &[]).unwrap_err();
            assert!(err.contains("changes.commitGone"), "{err}");
        }
        let info = &turns(f.app.path(), ID, None)[0];
        assert!(info.stats.is_none() && info.error.as_deref().unwrap().contains("changes.commitGone"));
    }

    #[test]
    fn repo_without_commit() {
        let f = Fixture::new();
        git(&f.repo(), &["checkout", "-q", "--orphan", "vide"]);
        git(&f.repo(), &["rm", "-rqf", "."]);
        f.write("avant.ts", "x\n");
        f.turn(1, || {
            f.write("a.ts", "un\n");
            f.commit();
        });
        assert_eq!(f.list(Some(1)), ["a.ts:Added:+1-0"]);
        assert_eq!(f.list(None), ["a.ts:Added:+1-0"]);
    }

    #[test]
    fn turns_with_their_request() {
        let f = Fixture::new();
        fs::write(
            f.transcript(),
            [
                user_line("Avant les photos", 1),
                user_line("Corrige\nle menu", 9),
                user_line("Et la barre", 12),
                user_line("<command-name>/model</command-name>", 21),
                user_line("<local-command-stdout>Set model</local-command-stdout>", 21),
                user_line("<command-name>/pair-review</command-name><command-args>vite</command-args>", 22),
            ]
            .concat(),
        )
        .unwrap();
        f.turn(10_000, || {
            f.write("a.ts", "un\ntrois\n");
            f.write("b.ts", "un\n");
        });
        f.turn(20_000, || ());
        // Ouvert par une tâche de fond.
        f.turn(30_000, || ());
        // Photo de début ratée.
        fs::write(f.app.path().join("turns").join(ID).join("40000-start.json"), "").unwrap();
        let got = turns(f.app.path(), ID, Some(&f.transcript()));
        assert_eq!(got.iter().map(|t| t.id).collect::<Vec<_>>(), [10_000, 20_000, 30_000, 40_000]);
        assert_eq!(got.iter().map(|t| t.prompt.as_deref()).collect::<Vec<_>>(), [Some("Corrige le menu"), Some("/pair-review vite"), None, None]);
        assert_eq!((got[0].started_at, got[0].ended_at), (9_000, Some(20_000)));
        assert_eq!(got[0].stats, Some(Stats { files: 2, added: 1, removed: 2, uncertain: 2 }));
        assert_eq!(got[1].stats, Some(Stats { files: 0, added: 0, removed: 0, uncertain: 0 }));
        assert!(got[3].error.as_deref().unwrap().contains("changes.noPhoto"));
    }

    #[test]
    fn turns_with_their_reply_and_origin() {
        let f = Fixture::new();
        let text = |s: u32, side: bool| json!({"type": "assistant", "isSidechain": side, "timestamp": format!("1970-01-01T00:00:{s:02}.000Z"), "message": {"content": [{"type": "text", "text": "dit \"user\""}]}}).to_string() + "\n";
        let lines = [user_line("Corrige", 10), text(11, false), edit_line(&f.repo().join("a.ts"), 12), text(13, false), text(14, true), user_line("Encore", 21), text(22, false), user_line("Et ?", 31)];
        fs::write(f.transcript(), lines.concat()).unwrap();
        f.turn(10_000, || {
            f.write("a.ts", "un\n");
            f.write("b.ts", "un\n");
        });
        // a.ts n'est touché que par le shell.
        f.turn(20_000, || f.write("a.ts", "deux\n"));
        f.turn(30_000, || ());
        let got = turns(f.app.path(), ID, Some(&f.transcript()));
        assert_eq!(got.iter().map(|t| t.reply_lines).collect::<Vec<_>>(), [Some((1, 3)), Some((6, 6)), None]);
        let origins = |t: &TurnInfo| t.stats.map(|s| (s.files, s.uncertain));
        assert_eq!(got.iter().map(origins).collect::<Vec<_>>(), [Some((2, 1)), Some((1, 1)), Some((0, 0))]);
        assert_eq!(serde_json::to_value(&got[0]).unwrap()["replyLines"], json!([1, 3]));
        // Totaux gardés en mémoire : mêmes réponses.
        assert_eq!(turns(f.app.path(), ID, Some(&f.transcript())), got);
    }

    #[test]
    fn external_diff_needs_both_versions() {
        let f = Fixture::new();
        for name in ["clean.bin", "dirty.bin"] {
            fs::write(f.repo().join(name), b"\0commit").unwrap();
        }
        f.commit();
        fs::write(f.repo().join("dirty.bin"), b"\0avant le tour").unwrap();
        f.turn(1, || {
            f.write("a.ts", "un\n");
            f.write("new.ts", "x\n");
            fs::remove_file(f.repo().join("c.ts")).unwrap();
            for name in ["clean.bin", "dirty.bin"] {
                fs::write(f.repo().join(name), b"\0pendant le tour").unwrap();
            }
        });
        let tools = [ExternalDiffTool { pattern: "*".into(), command: "x {old} {new}".into() }];
        let openable = |turn| -> Vec<String> {
            let all = files(f.app.path(), ID, None, turn, false, &[], &tools).unwrap().files;
            all.into_iter().filter(|c| c.file.external_diff).map(|c| c.file.path).collect()
        };
        // new.ts et c.ts (supprimé) n'ont qu'une version. dirty.bin : sa version de départ n'est ni dans git ni dans la photo.
        assert_eq!(openable(None), ["a.ts", "clean.bin"]);
        assert_eq!(openable(Some(1)), ["a.ts", "clean.bin"]);
        assert!(files(f.app.path(), ID, None, None, false, &[], &[]).unwrap().files.iter().all(|c| !c.file.external_diff));

        // Même nom, même étendue : dossiers différents.
        let dir_of = |turn, p: &str| sides_dir(ID, turn, &f.repo().join(p));
        assert_ne!(dir_of(None, "a/index.ts"), dir_of(None, "b/index.ts"));
        assert_ne!(dir_of(None, "a/index.ts"), dir_of(Some(1), "a/index.ts"));

        let dir = tempfile::tempdir().unwrap();
        let sides = |turn, path: &str| {
            let found = find(f.app.path(), ID, turn).unwrap();
            let (repo, delta) = found.deltas.iter().find(|(_, d)| d.path == path).unwrap();
            delta.write_sides(repo, dir.path()).map(|both| both.map(|p| (fs::read(&p).unwrap(), p.starts_with(repo))))
        };
        let of = |bytes: &[u8], in_repo| (bytes.to_vec(), in_repo);
        assert_eq!(sides(Some(1), "clean.bin").unwrap(), [of(b"\0commit", false), of(b"\0pendant le tour", true)]);
        assert!(sides(Some(1), "dirty.bin").unwrap_err().contains("vcs.noBaseFile"));
        // Modifiés après le tour : sa fin n'est plus sur le disque.
        f.write("a.ts", "après\n");
        fs::write(f.repo().join("clean.bin"), b"\0bien apres").unwrap();
        assert_eq!(openable(Some(1)), ["a.ts"]);
        assert_eq!(sides(Some(1), "a.ts").unwrap(), [of(b"un\ndeux\n", false), of(b"un\n", false)]);
        assert_eq!(sides(None, "a.ts").unwrap(), [of(b"un\ndeux\n", false), of("après\n".as_bytes(), true)]);
    }

    /// Workspace simulé `dir` (`//d/` au dépôt), changelist 42 : `edit.txt`, `add.txt` et `Hero.uasset`
    /// modifiés, `same.txt` ouvert mais identique ; `other.txt` ouvert dans la 7 ; `loose.txt` modifié
    /// sans être ouvert.
    fn serve_p4(dir: &Path) {
        for (name, text) in [("edit.txt", "un\nDEUX\n"), ("add.txt", "neuf\n"), ("Hero.uasset", "\0h"), ("same.txt", "x\n"), ("other.txt", "b\n"), ("loose.txt", "b\n")] {
            fs::write(dir.join(name), text).unwrap();
        }
        let dir = dir.to_path_buf();
        vcs::p4::fake::serve(move |args, stdin| {
            let local = |n: &str| dir.join(n).to_string_lossy().into_owned();
            let name = |line: &str| line.rsplit(['/', '\\']).next().unwrap().to_string();
            let asked: Vec<String> = stdin.lines().map(name).collect();
            let rec = |n: &str, action: &str, kind: &str, change: &str| json!({"depotFile": format!("//d/{n}"), "action": action, "type": kind, "change": change});
            let lot = [rec("edit.txt", "edit", "text", "42"), rec("add.txt", "add", "text", "42"), rec("Hero.uasset", "edit", "binary+l", "42"), rec("same.txt", "edit", "text", "42")];
            let other = rec("other.txt", "edit", "text", "7");
            let of_asked = |list: Vec<Value>| list.into_iter().filter(|r| asked.contains(&name(r["depotFile"].as_str().unwrap()))).collect::<Vec<_>>();
            let recs: Vec<Value> = match args {
                "opened -c 42" => lot.to_vec(),
                "opened -c 43" => vec![json!({"data": "Change 43 unknown.\n", "generic": 2, "severity": 3})],
                "-x - opened" => {
                    let outside = json!({"data": "Path 'C:\\t' is not under client's root 'C:\\w'.\n", "generic": 3, "severity": 3});
                    of_asked(lot.into_iter().chain([other]).collect()).into_iter().chain(asked.contains(&"hors.txt".to_string()).then_some(outside)).collect()
                }
                "-x - diff -sr" => of_asked(vec![rec("same.txt", "", "text", "")]),
                "-x - reconcile -n" => of_asked(vec![rec("loose.txt", "edit", "text", "")]),
                "-x - where" => asked.iter().map(|n| json!({"depotFile": format!("//d/{n}"), "path": local(n)})).collect(),
                "-x - diff -du" | "-x - diff -f -du" => {
                    return asked.iter().map(|n| format!("--- //d/{n}\t2026\n+++ {}\t2026\n@@ -1 +1 @@\n-a\n+b\n", local(n))).collect();
                }
                _ => panic!("commande p4 inattendue : {args}"),
            };
            recs.iter().map(|r| format!("{r}\n")).collect()
        });
    }

    /// État p4 de la conversation, tel que l'écrit le hook.
    fn p4_state(app: &Path, dir: &Path, more: Value) -> Repo {
        let mut state = json!({"cwd": dir, "kind": "p4", "client": "ws"});
        state.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        fs::create_dir_all(app.join("changelists")).unwrap();
        fs::write(app.join("changelists").join(format!("{ID}.json")), state.to_string()).unwrap();
        Repo { kind: vcs::Kind::P4, root: dir.to_path_buf(), client: Some("ws".into()), user: None }
    }

    #[test]
    fn p4_changelist_and_edited_files() {
        let (ws, app) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let transcript = ws.path().join(format!("{ID}.jsonl"));
        let edits = ["edit.txt", "same.txt", "other.txt", "loose.txt", "hors.txt"].map(|n| edit_line(&ws.path().join(n), 1));
        fs::write(&transcript, edits.concat()).unwrap();
        serve_p4(ws.path());
        let tools = [ExternalDiffTool { pattern: "*.uasset".into(), command: "x {old} {new}".into() }];
        let list = |change: Value| {
            let repo = p4_state(app.path(), ws.path(), json!({"change": change}));
            let got = p4_files(app.path(), &repo, ID, Some(&transcript), false, &[], &tools).unwrap();
            assert_eq!(got.root.as_deref(), Some(ws.path()));
            got.files
        };
        let short = |files: &[ChangedFile]| files.iter().map(|c| format!("{}:{:?}:{:?}", c.file.path, c.file.status, c.origin)).collect::<Vec<_>>();
        let files = list(json!("42"));
        assert_eq!(
            short(&files),
            ["add.txt:Added:Uncertain", "edit.txt:Modified:Tools", "Hero.uasset:Modified:Uncertain", "loose.txt:Modified:Tools", "other.txt:Modified:Tools"]
        );
        assert!(files[2].file.binary && files[2].file.external_diff && !files[1].file.external_diff);
        for i in [1, 3, 4] {
            assert_eq!(files[i].file.diff.as_deref().map(diff::count), Some((1, 1)));
        }
        // Case « Lu », en Perforce aussi.
        crate::changes_read::set(app.path(), ID, &ws.path().join("edit.txt").to_string_lossy(), files[1].fingerprint.clone()).unwrap();
        let read = |files: &[ChangedFile]| files.iter().map(|c| c.read.is_some() && c.read == c.fingerprint).collect::<Vec<_>>();
        assert_eq!(read(&list(json!("42"))), [false, true, false, false, false]);
        // Sans changelist, ou changelist supprimée hors de l'app : seulement les fichiers des outils.
        let edited = ["edit.txt:Modified:Tools", "loose.txt:Modified:Tools", "other.txt:Modified:Tools"];
        assert_eq!(short(&list(Value::Null)), edited);
        assert_eq!(short(&list(json!("43"))), edited);
    }

    #[test]
    fn p4_ticket_shows_only_its_work() {
        let (ws, app) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        serve_p4(ws.path());
        // Au lancement : `add.txt` tel qu'il est encore, `edit.txt` et `same.txt` avec un autre contenu.
        let photo = app.path().join("tickets").join(ID);
        fs::create_dir_all(&photo).unwrap();
        fs::write(photo.join("0"), "un\nDEUX\ntrois\n").unwrap();
        fs::write(photo.join("1"), "avant\n").unwrap();
        let opened = |n: &str, stamp: Stamp, copy: Option<&str>| json!({"local": ws.path().join(n), "change": "42", "stamp": stamp, "copy": copy});
        let base = json!({"change": "42", "files": [
            opened("add.txt", file_stamp(&ws.path().join("add.txt")), None),
            opened("edit.txt", Some((1, 1)), Some("0")),
            opened("same.txt", Some((1, 1)), Some("1")),
        ]});
        fs::write(photo.join("base.json"), base.to_string()).unwrap();
        let repo = p4_state(app.path(), ws.path(), json!({"change": "42", "base": ID}));
        let got = p4_files(app.path(), &repo, ID, None, false, &[], &[]).unwrap().files;
        let short = got.iter().map(|c| (c.file.path.as_str(), c.file.diff.as_deref().map(diff::count))).collect::<Vec<_>>();
        // `same.txt` est revenu à la version du dépôt : c'est le travail du ticket.
        assert_eq!(short, [("edit.txt", Some((0, 1))), ("Hero.uasset", None), ("same.txt", Some((1, 1)))]);
        // Blancs seuls ; puis avec un autre changement, que le diff décodé ne montre pas.
        let fold = |before: &[u8], after: &[u8]| {
            fs::write(photo.join("0"), before).unwrap();
            fs::write(ws.path().join("edit.txt"), after).unwrap();
            let got = p4_files(app.path(), &repo, ID, None, false, &[], &[]).unwrap().files;
            got.into_iter().find(|c| c.file.path == "edit.txt").unwrap().folded
        };
        assert_eq!(fold(b"un\ndeux\n", b"un\n  deux\n"), Some(Fold::Whitespace));
        assert_eq!(fold(b"\xE9\ndeux\n", b"\xE8\n  deux\n"), None);
    }

    #[test]
    fn p4_error_is_not_an_empty_list() {
        let (ws, app) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let transcript = ws.path().join(format!("{ID}.jsonl"));
        fs::write(&transcript, edit_line(&ws.path().join("a.txt"), 1)).unwrap();
        vcs::p4::fake::serve(|_, _| r#"{"data":"Your session has expired, please login again.\n","generic":4,"severity":3}"#.into());
        let repo = p4_state(app.path(), ws.path(), json!({}));
        let err = p4_files(app.path(), &repo, ID, Some(&transcript), false, &[], &[]).unwrap_err();
        assert!(err.contains("session has expired"), "{err}");
    }

    /// Lecture seule sur un vrai workspace :
    /// `CM_P4_TEST_DIR=<dossier> CM_APP_DIR=<données de l'app> CM_TRANSCRIPT=<…/id.jsonl> cargo test -- --ignored --nocapture p4_live_changes`.
    #[test]
    #[ignore]
    fn p4_live_changes() {
        let var = |k: &str| PathBuf::from(std::env::var(k).expect(k));
        let transcript = var("CM_TRANSCRIPT");
        let id = transcript.file_stem().unwrap().to_string_lossy().into_owned();
        let repo = vcs::p4::detect(&var("CM_P4_TEST_DIR")).expect("workspace p4");
        for ignore_ws in [false, true] {
            for c in p4_files(&var("CM_APP_DIR"), &repo, &id, Some(&transcript), ignore_ws, &[], &[]).unwrap().files {
                let f = c.file;
                println!("{:?} {:?} {} binaire={} diff={:?} vue={:?}", c.origin, f.status, f.path, f.binary, f.diff.as_deref().map(diff::count), f.view.as_deref().map(diff::count));
            }
        }
    }

    #[test]
    fn no_photo_no_changes() {
        let f = Fixture::new();
        let got = files(f.app.path(), ID, None, None, false, &[], &[]).unwrap();
        assert!(got.root.is_none() && got.files.is_empty());
        assert!(files(f.app.path(), ID, None, Some(1), false, &[], &[]).unwrap_err().contains("changes.noPhoto"));
    }
}

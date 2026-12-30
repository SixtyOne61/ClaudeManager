//! Tickets du Chantier en Perforce (ADR 0012). Un fichier ouvert n'est que dans une changelist
//! par workspace : deux tickets qui touchent le même fichier ne peuvent pas avoir chacun la leur.
//!
//! - **Changelist de lot** : les conversations lancées pour les tickets d'un même lot partagent
//!   une changelist `[Claude] <lot>`, jusqu'à sa soumission. Son numéro est dans
//!   `tickets/lots/<empreinte>.json`, lu par le hook (voir changelist.rs).
//! - **Photo de départ** : au lancement d'un ticket, l'app note les fichiers déjà ouverts dans le
//!   workspace et copie ceux qui sont du texte (`tickets/<conversation>/`). La review du ticket
//!   ne montre que ce qui a changé depuis, fichiers partagés avec un ticket précédent compris.

use super::changelist::{self, ConvState, Lock, VcsError};
use super::{diff, p4, FileDiff, Kind, Repo, Status};
use crate::fsutil::{path_key, read_json, write_atomic};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// Taille au-delà de laquelle un fichier texte n'est pas copié : seule sa modification est vue.
const MAX_COPY_BYTES: u64 = 5 * 1024 * 1024;

/// Lot d'une conversation lancée pour un ticket.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LotRef {
    /// Workspace, dossier du projet et dossier du lot.
    pub key: String,
    pub title: String,
}

/// Changelist d'un lot (contenu de `lots/<empreinte>.json`).
#[derive(Serialize, Deserialize)]
struct LotRecord {
    key: String,
    change: String,
}

/// Fichier ouvert dans le workspace au lancement du ticket.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BaseFile {
    pub local: String,
    pub change: String,
    /// Date et taille (`None` : absent du disque).
    stamp: Option<(u64, u64)>,
    /// Nom de la copie de son contenu (`None` : binaire, trop gros ou absent).
    copy: Option<String>,
}

/// Photo de départ d'un ticket.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Base {
    /// Changelist du lot à ce moment-là.
    change: Option<String>,
    files: Vec<BaseFile>,
    #[serde(skip)]
    dir: PathBuf,
}

fn root(app_dir: &Path) -> PathBuf {
    app_dir.join("tickets")
}

/// Empreinte stable (FNV-1a) de la clé d'un lot, pour son nom de fichier.
fn lot_file(app_dir: &Path, key: &str) -> PathBuf {
    let hash = key.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    root(app_dir).join("lots").join(format!("{hash:016x}.json"))
}

/// Un seul processus à la fois lit, crée ou oublie la changelist d'un lot.
pub fn lock_lot(app_dir: &Path, lot: &LotRef) -> Option<Lock> {
    Lock::acquire(lot_file(app_dir, &lot.key).with_extension("lock"))
}

pub fn lot_change(app_dir: &Path, lot: &LotRef) -> Option<String> {
    let rec: LotRecord = serde_json::from_value(read_json(&lot_file(app_dir, &lot.key))?).ok()?;
    (rec.key == lot.key).then_some(rec.change)
}

pub fn set_lot_change(app_dir: &Path, lot: &LotRef, change: Option<&str>) {
    let path = lot_file(app_dir, &lot.key);
    match change {
        Some(c) => {
            if let Ok(data) = serde_json::to_vec_pretty(&LotRecord { key: lot.key.clone(), change: c.to_string() }) {
                let _ = write_atomic(&path, &data);
            }
        }
        None => {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Prépare la conversation `session_id`, avant son premier message, pour un ticket du lot
/// `lot_dir` (rien à faire hors p4) : rattachée à la changelist du lot, avec sa photo de départ.
/// `previous` : conversation précédente du même ticket (ticket relancé) ; tant que la changelist
/// du lot n'est pas soumise, sa photo est reprise, pour que son travail reste relu.
/// Photo impossible (p4 ne répond pas) : le ticket se lance quand même, l'erreur est signalée
/// comme les autres erreurs p4, et sa review montrera toute la changelist.
#[allow(clippy::too_many_arguments)] // valeurs sans lien entre elles, un seul appelant
pub fn prepare(app_dir: &Path, repo: &Repo, session_id: &str, cwd: &str, lot_dir: &str, lot_title: &str, previous: Option<&str>, now: u64) -> Result<(), String> {
    if repo.kind != Kind::P4 {
        return Ok(());
    }
    crate::actions::validate_session_id(session_id)?;
    let lot = LotRef {
        key: format!("{}|{}|{lot_dir}", repo.client.as_deref().unwrap_or(""), path_key(cwd)),
        title: if lot_title.trim().is_empty() { lot_dir.to_string() } else { lot_title.trim().to_string() },
    };
    let change = {
        let _lock = lock_lot(app_dir, &lot);
        let change = lot_change(app_dir, &lot);
        if change.as_deref().is_some_and(|c| p4::is_pending(repo, c) == Some(false)) {
            set_lot_change(app_dir, &lot, None);
            None
        } else {
            change
        }
    };
    let reused = previous
        .and_then(|p| changelist::load(app_dir, p)?.base)
        .filter(|id| change.is_some() && load(app_dir, id).is_some_and(|b| b.change.is_none() || b.change == change));
    let (base, last_error) = match reused {
        Some(id) => (Some(id), None),
        None => match snapshot(&root(app_dir).join(session_id), repo, change) {
            Ok(()) => (Some(session_id.to_string()), None),
            Err(message) => (None, Some(VcsError { message, at: now })),
        },
    };
    let state = ConvState { lot: Some(lot), base, last_error, ..ConvState::new(cwd, repo) };
    changelist::save(app_dir, session_id, &state);
    Ok(())
}

/// Écrit dans `dir` la photo des fichiers ouverts du workspace.
fn snapshot(dir: &Path, repo: &Repo, change: Option<String>) -> Result<(), String> {
    let _ = std::fs::remove_dir_all(dir);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let files = p4::opened_locals(repo)?
        .into_iter()
        .enumerate()
        .map(|(i, (local, change))| {
            let path = Path::new(&local);
            let stamp = crate::sessions::file_stamp(path);
            let copy = stamp
                .filter(|(_, size)| *size <= MAX_COPY_BYTES)
                .and_then(|_| std::fs::read(path).ok())
                .filter(|bytes| !diff::is_binary(bytes))
                .map(|bytes| std::fs::write(dir.join(i.to_string()), bytes).map(|()| i.to_string()))
                .transpose()
                .map_err(|e| e.to_string())?;
            Ok(BaseFile { local, change, stamp, copy })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let data = serde_json::to_vec(&Base { change, files, dir: PathBuf::new() }).map_err(|e| e.to_string())?;
    write_atomic(&dir.join("base.json"), &data).map_err(|e| e.to_string())
}

/// Photo prise au lancement de la conversation `id`.
fn load(app_dir: &Path, id: &str) -> Option<Base> {
    crate::actions::validate_session_id(id).ok()?;
    let dir = root(app_dir).join(id);
    let base: Base = serde_json::from_value(read_json(&dir.join("base.json"))?).ok()?;
    Some(Base { dir, ..base })
}

/// Photo de départ du ticket de cette conversation (`None` : pas une conversation de ticket).
pub fn base_of(app_dir: &Path, session_id: &str) -> Option<Base> {
    load(app_dir, &changelist::load(app_dir, session_id)?.base?)
}

/// Supprime les photos qu'aucune conversation connue n'utilise plus, après un jour.
pub fn purge(app_dir: &Path) {
    let used: HashSet<String> = changelist::states(app_dir).filter_map(|(_, s)| s.base).collect();
    let limit = crate::fsutil::now_ms().saturating_sub(crate::fsutil::DAY_MS);
    for e in std::fs::read_dir(root(app_dir)).into_iter().flatten().flatten() {
        let id = e.file_name().to_string_lossy().to_string();
        let old = crate::sessions::file_stamp(&e.path().join("base.json")).is_some_and(|(mtime, _)| mtime <= limit);
        if old && !used.contains(&id) && crate::actions::validate_session_id(&id).is_ok() {
            let _ = std::fs::remove_dir_all(e.path());
        }
    }
}

impl Base {
    fn file(&self, local: &str) -> Option<&BaseFile> {
        let key = path_key(local);
        self.files.iter().find(|f| path_key(&f.local) == key)
    }

    /// La changelist `change` contenait-elle déjà des fichiers au lancement du ticket ?
    pub fn had_files_in(&self, change: &str) -> bool {
        self.files.iter().any(|f| f.change == change)
    }

    /// Le fichier `local` était-il déjà ouvert au lancement du ticket ?
    pub fn knows(&self, local: &str) -> bool {
        self.file(local).is_some()
    }

    /// Copie du contenu de départ d'un fichier déjà ouvert au lancement.
    pub fn copy_of(&self, local: &str) -> Option<PathBuf> {
        self.file(local)?.copy.as_ref().map(|c| self.dir.join(c))
    }

    /// Réduit le diff `f` (par rapport au dépôt) du fichier `local` au travail du ticket.
    /// `None` : inchangé depuis le lancement. Binaire modifié depuis : gardé tel quel.
    pub fn narrow(&self, local: &str, f: FileDiff, ignore_ws: bool) -> Option<FileDiff> {
        let Some(before) = self.file(local) else { return Some(f) };
        if before.stamp == crate::sessions::file_stamp(Path::new(local)) {
            return None;
        }
        let Some(old) = self.copy_of(local).and_then(|p| std::fs::read(p).ok()) else { return Some(f) };
        let old_text = String::from_utf8_lossy(&old);
        let (status, text) = match std::fs::read(local) {
            Err(_) => (Status::Deleted, diff::deleted(&f.path, &old_text)),
            Ok(new) if new == old => return None,
            Ok(new) if diff::is_binary(&new) => return Some(f),
            Ok(new) => (Status::Modified, diff::unified(&f.path, &old_text, &String::from_utf8_lossy(&new), ignore_ws)),
        };
        Some(FileDiff { status, binary: false, diff: Some(text), ..f })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vcs::changelist::{changelist_of, run, Action};
    use crate::vcs::{files, Scope};

    fn id(n: u32) -> String {
        format!("{n}23e4567-e89b-12d3-a456-426614174000")
    }

    fn modified(path: &str) -> FileDiff {
        FileDiff { path: path.into(), status: Status::Added, binary: false, diff: Some("tout".into()), view: None, ws_only: false, external_diff: false }
    }

    #[test]
    fn narrow_keeps_only_the_ticket_work() {
        let tmp = tempfile::tempdir().unwrap();
        let path = |n: &str| tmp.path().join(n).to_string_lossy().to_string();
        for (n, text) in [("same", "a\n"), ("edited", "a\nb\n"), ("gone", "a\n"), ("bin", "\0a")] {
            std::fs::write(path(n), text).unwrap();
        }
        let dir = tmp.path().join("base");
        std::fs::create_dir(&dir).unwrap();
        std::fs::write(dir.join("0"), "a\nb\n").unwrap();
        std::fs::write(dir.join("1"), "a\n").unwrap();
        let stamp = crate::sessions::file_stamp(Path::new(&path("same")));
        let file = |n: &str, stamp, copy: Option<&str>| BaseFile { local: path(n), change: "42".into(), stamp, copy: copy.map(str::to_string) };
        let base = Base {
            change: None,
            files: vec![file("same", stamp, None), file("edited", Some((1, 1)), Some("0")), file("gone", Some((1, 1)), Some("1")), file("bin", Some((1, 1)), None)],
            dir,
        };
        assert!(base.had_files_in("42") && !base.had_files_in("43"));
        std::fs::write(path("edited"), "a\nb\nc\n").unwrap();
        std::fs::remove_file(path("gone")).unwrap();
        assert_eq!(base.narrow(&path("same"), modified("same"), false), None);
        let f = base.narrow(&path("edited"), modified("edited"), false).unwrap();
        assert_eq!((f.status, f.diff.as_deref()), (Status::Modified, Some("--- a/edited\n+++ b/edited\n@@ -1,2 +1,3 @@\n a\n b\n+c\n")));
        assert_eq!(base.narrow(&path("gone"), modified("gone"), false).unwrap().status, Status::Deleted);
        assert_eq!(base.narrow(&path("bin"), modified("bin"), false), Some(modified("bin")));
        assert_eq!(base.narrow(&path("new"), modified("new"), false), Some(modified("new")));
    }

    /// Tickets enchaînés sur un vrai serveur, jetable : `P4PORT` doit être de la forme
    /// `rsh:<p4d> -r <dossier vide> -i`, avec `P4CLIENT`, `P4USER` et `P4CONFIG` propres au test.
    /// `cargo test -- --ignored p4_live_tickets`.
    #[test]
    #[ignore]
    fn p4_live_tickets() {
        assert!(std::env::var("P4PORT").is_ok_and(|p| p.starts_with("rsh:")), "serveur jetable seulement");
        let ws = tempfile::tempdir().unwrap();
        let app = tempfile::tempdir().unwrap();
        let app = app.path();
        let root = ws.path();
        let cwd = root.to_string_lossy().to_string();
        let sh = |args: &[&str], stdin: Option<&str>| {
            let out = crate::vcs::run("p4", args, root, stdin).unwrap();
            assert!(out.ok, "{args:?} {}", out.raw());
            out.stdout
        };
        let spec = sh(&["client", "-o"], None);
        sh(&["client", "-i"], Some(&spec));
        let local = |n: &str| root.join(n).to_string_lossy().to_string();
        for n in ["a.txt", "b.txt", "c.txt"] {
            std::fs::write(local(n), "1\n").unwrap();
            sh(&["add", &local(n)], None);
        }
        sh(&["submit", "-d", "init"], None);

        let repo = p4::detect(root).unwrap().expect("workspace");
        let prep = |n: u32, lot: &str, previous: Option<&str>| prepare(app, &repo, &id(n), &cwd, lot, lot, previous, 1).unwrap();
        // Comme les hooks autour d'un outil Write.
        let write = |n: u32, name: &str, text: &str| {
            let detect = |_: &str| Ok(repo.clone());
            if Path::new(&local(name)).exists() {
                run(app, &id(n), &cwd, None, Action::Edit(local(name)), 1, detect);
            }
            std::fs::write(local(name), text).unwrap();
            run(app, &id(n), &cwd, None, Action::Add(local(name)), 1, detect);
            assert_eq!(changelist::load(app, &id(n)).unwrap().last_error, None);
        };
        let review = |n: u32, change: &str, edited: &[&str]| -> Vec<(String, Status, String)> {
            let scope = Scope::Ticket { base: base_of(app, &id(n)).unwrap(), edited: edited.iter().map(|e| local(e)).collect() };
            files(&repo, Some(change), &scope).unwrap().into_iter().map(|f| (f.path, f.status, f.diff.unwrap())).collect()
        };
        let paths = |r: &[(String, Status, String)]| r.iter().map(|f| f.0.clone()).collect::<Vec<_>>();

        // Ticket 1 : modifie a, crée n.
        prep(1, "menu", None);
        write(1, "a.txt", "1\n2\n");
        write(1, "n.txt", "n1\n");
        let cl = changelist_of(app, &id(1)).unwrap();
        assert_eq!(paths(&review(1, &cl, &[])), ["a.txt", "n.txt"]);
        assert!(!base_of(app, &id(1)).unwrap().had_files_in(&cl));

        // Ticket 2, même lot : mêmes fichiers, et b. Même changelist, seulement son travail.
        prep(2, "menu", None);
        assert_eq!(review(2, &cl, &[]), []);
        write(2, "a.txt", "1\n2\n3\n");
        write(2, "b.txt", "1\n2\n");
        write(2, "n.txt", "n1\nn2\n");
        assert_eq!(changelist_of(app, &id(2)).as_deref(), Some(cl.as_str()));
        assert!(base_of(app, &id(2)).unwrap().had_files_in(&cl));
        let r = review(2, &cl, &[]);
        assert_eq!(paths(&r), ["a.txt", "b.txt", "n.txt"]);
        assert!(r[0].2.contains("+3") && !r[0].2.contains("+2"), "{}", r[0].2);
        assert_eq!(r[2].1, Status::Modified);
        assert_eq!(files(&repo, Some(&cl), &Scope::All).unwrap().len(), 3);

        // Ticket 2 relancé : la photo de son premier lancement est reprise.
        prep(3, "menu", Some(&id(2)));
        assert_eq!(paths(&review(3, &cl, &[])), ["a.txt", "b.txt", "n.txt"]);

        // Autre lot : a reste dans la première changelist, mais la review le montre.
        prep(4, "autre", None);
        write(4, "a.txt", "1\n2\n3\n4\n");
        assert_eq!(changelist_of(app, &id(4)), None);
        write(4, "c.txt", "1\n2\n");
        let other = changelist_of(app, &id(4)).unwrap();
        assert_ne!(other, cl);
        let r = review(4, &other, &["a.txt", "c.txt"]);
        assert_eq!(paths(&r), ["a.txt", "c.txt"]);
        assert!(r[0].2.contains("+4") && !r[0].2.contains("+3"), "{}", r[0].2);
        assert!(sh(&["-ztag", "describe", "-s", &other], None).contains("[Claude] autre"));

        // Changelist du lot soumise hors de l'app : la modification suivante en crée une nouvelle,
        // que le hook le découvre (conversation ouverte) ou le lancement d'un ticket.
        sh(&["submit", "-c", &cl], None);
        write(2, "b.txt", "1\n2\n3\n");
        let next = changelist_of(app, &id(1)).unwrap();
        assert_ne!(next, cl);
        assert_eq!(p4::has_opened(&repo, &next), Some(true));
        sh(&["submit", "-c", &next], None);
        prep(5, "menu", Some(&id(2)));
        assert_eq!(changelist_of(app, &id(5)), None);
        assert_eq!(changelist::load(app, &id(5)).unwrap().base, Some(id(5)));
    }
}

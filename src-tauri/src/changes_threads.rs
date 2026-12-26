//! Fils de commentaire des Changements, hors review (.scratch/changements/spec.md,
//! « Commentaires ») : mêmes règles que ceux d'une review (review/threads.rs), sans reviewer.
//!
//! Enregistrés par conversation à côté de ses photos de tour (`turns\<conversation>\threads.json`,
//! voir turn_photo.rs), avec lesquelles ils sont supprimés ; en Perforce aussi, où il n'y a pas de
//! photos. `Thread::file` est ici un chemin complet : le dépôt affiché change quand la conversation
//! passe dans un worktree.
//!
//! Les lignes commentées sont données avec leur texte, tel qu'affiché : l'agent a pu modifier le
//! fichier depuis, ou le commentaire porter sur un tour passé.
//!
//! « Pourquoi ? » ouvre un fil par une question toute faite ([`Thread::question`]) : l'agent est prié
//! d'expliquer sans rien modifier. La suite du fil est un échange ordinaire.

use crate::fsutil::{path_key, write_atomic};
use crate::review::state::{Phase, Speaker, Thread, ThreadStatus};
use crate::review::threads::{self, ThreadList, PROPOSE_MARK};
use crate::ui_error::ui_err;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Threads {
    threads: Vec<Thread>,
    last_comment: u32,
}

impl ThreadList for Threads {
    fn threads(&mut self) -> &mut Vec<Thread> {
        &mut self.threads
    }

    fn last_comment(&mut self) -> &mut u32 {
        &mut self.last_comment
    }
}

/// Lignes commentées : leur plage et leur texte.
#[derive(Debug, Clone, Deserialize)]
pub struct Lines {
    range: (u32, u32),
    text: Vec<String>,
}

/// Une lecture suivie d'une écriture à la fois : la fenêtre des Changements et la fenêtre
/// principale (réponses de l'agent) modifient les mêmes fils.
static LOCK: Mutex<()> = Mutex::new(());

fn file(app_dir: &Path, session_id: &str) -> Result<PathBuf, String> {
    crate::actions::validate_session_id(session_id)?;
    Ok(crate::turn_photo::dir(app_dir, session_id).ok_or("identifiant invalide")?.join("threads.json"))
}

/// Un fichier illisible est une erreur : le remplacer perdrait les fils.
fn load(app_dir: &Path, session_id: &str) -> Result<Threads, String> {
    let path = file(app_dir, session_id)?;
    let unreadable = |e: String| ui_err("changes.threadsUnreadable", json!({ "path": path, "detail": e }));
    match std::fs::read(&path) {
        Ok(data) => serde_json::from_slice(&data).map_err(|e| unreadable(e.to_string())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Threads::default()),
        Err(e) => Err(unreadable(e.to_string())),
    }
}

/// Modifie les fils avec `change`, puis les enregistre s'ils ont changé.
fn update<T>(app_dir: &Path, session_id: &str, change: impl FnOnce(&mut Threads) -> Result<T, String>) -> Result<(Vec<Thread>, T), String> {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let before = load(app_dir, session_id)?;
    let mut list = before.clone();
    let out = change(&mut list)?;
    if list != before {
        let path = file(app_dir, session_id)?;
        path.parent().map_or(Ok(()), std::fs::create_dir_all).map_err(|e| e.to_string())?;
        let data = serde_json::to_vec_pretty(&list).map_err(|e| e.to_string())?;
        write_atomic(&path, &data).map_err(|e| e.to_string())?;
    }
    Ok((list.threads, out))
}

fn not_found() -> String {
    ui_err("review.threadNotFound", json!({}))
}

fn found(ok: bool) -> Result<(), String> {
    if ok { Ok(()) } else { Err(not_found()) }
}

/// Refuse un commentaire pendant la boucle automatique d'une review, chez l'auteur comme chez le
/// reviewer : l'app y tape déjà ses messages.
fn check_no_loop(app_dir: &Path, session_id: &str) -> Result<(), String> {
    let in_loop = crate::review::state::list(app_dir).iter().any(|r| r.phase == Phase::Loop && (r.author_id == session_id || r.reviewer_id == session_id));
    if in_loop { Err(ui_err("changes.reviewLoop", json!({}))) } else { Ok(()) }
}

fn read(path: &str) -> Option<Vec<String>> {
    threads::file_lines(Path::new(""), path)
}

/// Place un nouveau fil dans le fichier actuel, où ses lignes ont pu bouger. Obsolète si elles n'y
/// sont plus.
fn settle(t: &mut Thread) {
    let Some((a, b)) = t.lines else { return };
    let lines = read(&t.file).unwrap_or_default();
    // Blancs ignorés, un gestionnaire de versions peut afficher l'ancienne indentation.
    let bare = |s: &str| s.split_whitespace().collect::<String>();
    let start = threads::find_by(&lines, &t.anchor, a, |x, y| x.trim_end() == y.trim_end())
        .or_else(|| threads::find_by(&lines, &t.anchor, a, |x, y| bare(x) == bare(y)));
    match start {
        Some(start) => {
            t.lines = Some((start, start + (b - a)));
            t.anchor = lines[start as usize - 1..][..t.anchor.len()].to_vec();
        }
        None => t.status = ThreadStatus::Obsolete,
    }
}

/// Nouveau fil sur `path` (chemin complet). Renvoie son identifiant.
fn add(app_dir: &Path, session_id: &str, path: &str, lines: Option<Lines>, text: &str, question: bool, now: u64) -> Result<(Vec<Thread>, String), String> {
    check_no_loop(app_dir, session_id)?;
    update(app_dir, session_id, |list| {
        // Le texte fait foi : il a autant de lignes que la plage.
        let lines = lines.filter(|l| !l.text.is_empty());
        let range = lines.as_ref().map(|l| (l.range.0, l.range.0 + l.text.len() as u32 - 1));
        let id = threads::add_comment(list, &path.replace('\\', "/"), range, text, now);
        if let Some(t) = list.find(&id) {
            t.question = question;
            if let Some(l) = lines {
                t.anchor = l.text;
                settle(t);
            }
        }
        Ok(id)
    })
}

fn reply(app_dir: &Path, session_id: &str, id: &str, text: &str, now: u64) -> Result<Vec<Thread>, String> {
    check_no_loop(app_dir, session_id)?;
    Ok(update(app_dir, session_id, |list| found(threads::reply(list, id, text, now)))?.0)
}

/// Les fils suivent leurs lignes. `files` : chemins complets des fichiers changés par toute la
/// conversation.
fn reanchor(app_dir: &Path, session_id: &str, files: &[String]) -> Result<Vec<Thread>, String> {
    let keys: HashSet<String> = files.iter().map(|f| path_key(f)).collect();
    let change = |list: &mut Threads| {
        let changed: Vec<String> = list.threads.iter().map(|t| t.file.clone()).filter(|f| keys.contains(&path_key(f))).collect();
        threads::reanchor(list, &changed, read);
        Ok(())
    };
    Ok(update(app_dir, session_id, change)?.0)
}

/// Repères du message tapé pour un fil, relus par [`user_part`].
const PREFIX: &str = "[Changements #";
const GONE: &str = "Le code commenté n'existe plus tel quel. C'était :";
const NOTE: &str = "(Commentaire de l'utilisateur sur ce que cette conversation a modifié.";
const QUESTION_NOTE: &str = "(Question posée depuis les Changements de cette conversation. Explique seulement, dans la langue de la question, sans modifier aucun fichier.)";

/// Question toute faite de « Pourquoi ? », tapée par [`prompt`] : pas une demande de l'utilisateur.
pub fn is_question(text: &str) -> bool {
    text.starts_with(PREFIX) && text.trim_end().ends_with(QUESTION_NOTE)
}

/// Ce que l'utilisateur a écrit dans un message tapé par [`prompt`], précédé de son emplacement.
/// `None` : un autre message.
pub fn user_part(text: &str) -> Option<&str> {
    let (_, rest) = text.strip_prefix(PREFIX)?.split_once("] ")?;
    let rest = &rest[..rest.rfind(NOTE)?];
    Some(rest.rfind(GONE).map_or(rest, |i| &rest[..i]).trim())
}

/// Message tapé dans la conversation pour un fil. `cwd` : son dossier, d'où partent les chemins.
fn prompt(app_dir: &Path, session_id: &str, id: &str, cwd: &str) -> Result<String, String> {
    let mut list = load(app_dir, session_id)?;
    let t = list.find(id).ok_or_else(not_found)?;
    let base = path_key(cwd) + "/";
    let place = t.location();
    let place = if path_key(&t.file).starts_with(&base) { place.get(base.len()..).unwrap_or(&place) } else { &place };
    let mut s = format!("{PREFIX}{}] {place} — {}\n\n", t.id, threads::last_comment(t));
    if t.status == ThreadStatus::Obsolete && !t.anchor.is_empty() {
        let quoted: String = t.anchor.iter().map(|l| format!("> {l}\n")).collect();
        s.push_str(&format!("{GONE}\n{quoted}\n"));
    }
    // Seule la question elle-même : l'utilisateur peut ensuite demander une correction dans le fil.
    if t.question && t.messages.iter().filter(|m| m.speaker == Speaker::User).count() == 1 {
        s.push_str(QUESTION_NOTE);
        return Ok(s);
    }
    s.push_str(&format!(
        "{NOTE} Réponds-lui, et corrige si tu le juges utile. Si le point te semble réglé, termine ta réponse par « {PROPOSE_MARK} ».)"
    ));
    Ok(s)
}

pub mod commands {
    use super::*;
    use crate::fsutil::now_ms;
    use tauri::{AppHandle, Emitter, Manager};

    /// Fils modifiés, pour la fenêtre des Changements.
    const EVT_THREADS: &str = "changes-threads";

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct Commented {
        pub threads: Vec<Thread>,
        pub thread_id: String,
    }

    fn app_dir(app: &AppHandle) -> PathBuf {
        app.state::<crate::AppState>().paths.app_dir.clone()
    }

    fn publish(app: &AppHandle, session_id: &str, threads: Vec<Thread>) -> Vec<Thread> {
        let _ = app.emit(EVT_THREADS, json!({ "sessionId": session_id, "threads": threads }));
        threads
    }

    #[tauri::command(async)]
    pub fn changes_threads(app: AppHandle, session_id: String) -> Result<Vec<Thread>, String> {
        Ok(load(&app_dir(&app), &session_id)?.threads)
    }

    /// Voir [`reanchor`].
    #[tauri::command(async)]
    pub fn changes_reanchor(app: AppHandle, session_id: String, files: Vec<String>) -> Result<Vec<Thread>, String> {
        reanchor(&app_dir(&app), &session_id, &files)
    }

    /// Nouveau commentaire sur `file` (chemin complet) ; `lines` absent : le fichier entier ; `question` : posée par
    /// « Pourquoi ? ».
    #[tauri::command(async)]
    pub fn changes_add_comment(app: AppHandle, session_id: String, file: String, lines: Option<Lines>, text: String, question: bool) -> Result<Commented, String> {
        let (threads, thread_id) = add(&app_dir(&app), &session_id, &file, lines, &text, question, now_ms())?;
        Ok(Commented { threads: publish(&app, &session_id, threads), thread_id })
    }

    #[tauri::command(async)]
    pub fn changes_reply(app: AppHandle, session_id: String, thread_id: String, text: String) -> Result<(), String> {
        publish(&app, &session_id, reply(&app_dir(&app), &session_id, &thread_id, &text, now_ms())?);
        Ok(())
    }

    #[tauri::command(async)]
    pub fn changes_set_resolved(app: AppHandle, session_id: String, thread_id: String, resolved: bool) -> Result<(), String> {
        let (threads, ()) = update(&app_dir(&app), &session_id, |list| found(threads::set_resolved(list, &thread_id, resolved)))?;
        publish(&app, &session_id, threads);
        Ok(())
    }

    /// Voir [`prompt`].
    #[tauri::command(async)]
    pub fn changes_thread_prompt(app: AppHandle, session_id: String, thread_id: String, cwd: String) -> Result<String, String> {
        prompt(&app_dir(&app), &session_id, &thread_id, &cwd)
    }

    /// Fin du tour lancé pour un fil : enregistre la réponse. `false` : pas encore écrite.
    #[tauri::command(async)]
    pub fn changes_thread_reply_read(app: AppHandle, session_id: String, thread_id: String, cwd: String, prompt: String) -> Result<bool, String> {
        let Some(reply) = crate::review::commands::last_reply(&app, &session_id, &cwd, &prompt) else { return Ok(false) };
        let (threads, ()) = update(&app_dir(&app), &session_id, |list| found(threads::record_author_reply(list, &thread_id, &reply, now_ms())))?;
        publish(&app, &session_id, threads);
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::review::state::Review;
    use std::fs;

    const ID: &str = "123e4567-e89b-12d3-a456-426614174000";
    const ID2: &str = "223e4567-e89b-12d3-a456-426614174000";

    struct Fixture {
        app: tempfile::TempDir,
        dir: tempfile::TempDir,
    }

    impl Fixture {
        fn new(text: &str) -> Self {
            let f = Self { app: tempfile::tempdir().unwrap(), dir: tempfile::tempdir().unwrap() };
            f.write(text);
            f
        }

        fn write(&self, text: &str) {
            fs::write(self.dir.path().join("a.ts"), text).unwrap();
        }

        fn path(&self) -> String {
            self.dir.path().join("a.ts").to_string_lossy().into_owned()
        }

        fn add(&self, range: (u32, u32), text: &[&str]) -> Thread {
            let lines = Lines { range, text: text.iter().map(|s| s.to_string()).collect() };
            let (all, id) = add(self.app.path(), ID, &self.path(), Some(lines), " Pourquoi ? ", false, 1).unwrap();
            all.into_iter().find(|t| t.id == id).unwrap()
        }

        fn stored(&self) -> Vec<Thread> {
            load(self.app.path(), ID).unwrap().threads
        }

        fn prompt(&self, id: &str) -> String {
            prompt(self.app.path(), ID, id, &self.dir.path().to_string_lossy()).unwrap()
        }
    }

    #[test]
    fn thread_is_saved_sent_and_answered() {
        let f = Fixture::new("un\ndeux\ntrois\n");
        let t = f.add((2, 3), &["deux", "trois"]);
        assert_eq!((t.id.as_str(), t.lines, t.status, t.pending_for_author), ("c1", Some((2, 3)), ThreadStatus::Open, true));
        assert_eq!(f.stored(), [t]);
        assert!(f.prompt("c1").starts_with("[Changements #c1] a.ts:2-3 — Pourquoi ?\n\n(Commentaire"), "{}", f.prompt("c1"));

        let (all, ()) = update(f.app.path(), ID, |l| found(threads::record_author_reply(l, "c1", "[Changements #c1] Fait. (résolution proposée)", 2))).unwrap();
        assert_eq!((all[0].messages[1].speaker, all[0].messages[1].text.as_str()), (Speaker::Author, "Fait."));
        // Proposée, mais seul l'utilisateur résout.
        assert!(all[0].resolution_proposed && all[0].status == ThreadStatus::Open && !all[0].pending_for_author);

        reply(f.app.path(), ID, "c1", "Et là ?", 3).unwrap();
        assert!(f.stored()[0].pending_for_author);
        assert_eq!(user_part(&f.prompt("c1")), Some("a.ts:2-3 — Et là ?"));
        assert_eq!(user_part("[Changements #c1] écrit par l'utilisateur"), None);
        assert!(f.prompt("c1").contains("— Et là ?"));
        assert_eq!(f.add((1, 1), &["un"]).id, "c2");
        assert!(reply(f.app.path(), ID, "c9", "?", 3).unwrap_err().contains("threadNotFound"));
        // Aucune review n'est créée.
        assert!(crate::review::state::list(f.app.path()).is_empty());
    }

    #[test]
    fn thread_follows_its_lines_then_becomes_obsolete() {
        let f = Fixture::new("un\ndeux\n");
        f.add((2, 2), &["deux"]);
        let files = [f.path().replace('\\', "/")];
        f.write("zéro\nun\ndeux\n");
        assert_eq!(reanchor(f.app.path(), ID, &files).unwrap()[0].lines, Some((3, 3)));
        assert_eq!(f.stored()[0].lines, Some((3, 3)));
        f.write("zéro\n");
        assert_eq!(reanchor(f.app.path(), ID, &files).unwrap()[0].status, ThreadStatus::Obsolete);
        assert!(f.prompt("c1").contains("n'existe plus tel quel. C'était :\n> deux\n"));
        assert_eq!(user_part(&f.prompt("c1")), Some("a.ts:3 — Pourquoi ?"));
        f.write("deux\n");
        assert_eq!(reanchor(f.app.path(), ID, &files).unwrap()[0].status, ThreadStatus::Open);
        // Fichier qui n'est plus dans les Changements.
        assert_eq!(reanchor(f.app.path(), ID, &[]).unwrap()[0].status, ThreadStatus::Obsolete);
    }

    #[test]
    fn commented_lines_moved_since_they_were_shown() {
        let f = Fixture::new("neuf\nneuf\nun\n\tdeux\n");
        assert_eq!(f.add((1, 1), &["un"]).lines, Some((3, 3)));
        // Affichées avec une autre indentation : le texte gardé est celui du fichier.
        let t = f.add((2, 2), &["  deux"]);
        assert_eq!((t.lines, t.anchor), (Some((4, 4)), vec!["\tdeux".to_string()]));
        // Tour passé, dont le code a disparu.
        let gone = f.add((1, 2), &["vieux", "code"]);
        assert_eq!((gone.lines, gone.status), (Some((1, 2)), ThreadStatus::Obsolete));
    }

    #[test]
    fn whole_file_thread() {
        let f = Fixture::new("x\n");
        let (all, id) = add(f.app.path(), ID, "C:\\ailleurs\\img.png", None, "?", false, 1).unwrap();
        assert_eq!((all[0].file.as_str(), all[0].lines), ("C:/ailleurs/img.png", None));
        assert!(f.prompt(&id).starts_with("[Changements #c1] C:/ailleurs/img.png — ?"));
        assert_eq!(reanchor(f.app.path(), ID, &["C:/ailleurs/img.png".into()]).unwrap()[0].status, ThreadStatus::Open);
    }

    #[test]
    fn question_asks_to_explain_without_editing() {
        let f = Fixture::new("un\ndeux\n");
        for (text, id) in [("Pourquoi ce changement ?", "c1"), ("Why this change?", "c2")] {
            let lines = Lines { range: (1, 2), text: vec!["un".into(), "deux".into()] };
            let (all, new) = add(f.app.path(), ID, &f.path(), Some(lines), text, true, 1).unwrap();
            assert_eq!((new.as_str(), all.last().unwrap().question), (id, true));
            let sent = f.prompt(id);
            assert_eq!(sent, format!("[Changements #{id}] a.ts:1-2 — {text}\n\n{QUESTION_NOTE}"));
            // Ni invitation à corriger, ni demande de l'utilisateur.
            assert!(!sent.contains("corrige") && is_question(&sent));
            assert_eq!(crate::review::request::part_in(&sent), None);
        }
        assert!(f.stored()[0].question);
        // La suite du fil est un commentaire ordinaire.
        update(f.app.path(), ID, |l| found(threads::record_author_reply(l, "c1", "Parce que.", 2))).unwrap();
        reply(f.app.path(), ID, "c1", "Corrige alors.", 3).unwrap();
        assert!(!is_question(&f.prompt("c1")));
        assert_eq!(user_part(&f.prompt("c1")), Some("a.ts:1-2 — Corrige alors."));
    }

    #[test]
    fn no_comment_during_a_review_loop() {
        let f = Fixture::new("un\n");
        f.add((1, 1), &["un"]);
        let review = |phase| Review { author_id: ID.into(), reviewer_id: ID2.into(), phase, ..Default::default() };
        crate::review::state::save(f.app.path(), &review(Phase::Loop)).unwrap();
        for id in [ID, ID2] {
            assert!(add(f.app.path(), id, &f.path(), None, "?", false, 1).unwrap_err().contains("changes.reviewLoop"));
        }
        assert!(reply(f.app.path(), ID, "c1", "?", 1).unwrap_err().contains("changes.reviewLoop"));
        crate::review::state::save(f.app.path(), &review(Phase::Diff)).unwrap();
        reply(f.app.path(), ID, "c1", "?", 1).unwrap();
        // Les fils de la review restent à part.
        assert!(crate::review::state::load(f.app.path(), ID).unwrap().threads.is_empty());
    }

    #[test]
    fn threads_leave_with_the_photos() {
        let f = Fixture::new("un\n");
        f.add((1, 1), &["un"]);
        crate::turn_photo::remove(f.app.path(), ID);
        assert!(f.stored().is_empty());
        // Réponse tardive : rien n'est recréé.
        assert!(update(f.app.path(), ID, |l| found(threads::record_author_reply(l, "c1", "Fait.", 2))).is_err());
        assert!(!file(f.app.path(), ID).unwrap().exists());
    }

    #[test]
    fn unreadable_file_is_not_replaced() {
        let f = Fixture::new("un\n");
        f.add((1, 1), &["un"]);
        fs::write(file(f.app.path(), ID).unwrap(), "{").unwrap();
        assert!(add(f.app.path(), ID, &f.path(), None, "?", false, 1).unwrap_err().contains("threadsUnreadable"));
        assert_eq!(fs::read_to_string(file(f.app.path(), ID).unwrap()).unwrap(), "{");
    }
}

//! Fils de commentaire de l'utilisateur dans la fenêtre de diff (spec, « Fils de commentaire ») :
//! création, réponse, message tapé chez l'auteur, lecture de sa réponse, résolution, et
//! **ré-ancrage** des fils quand le code bouge.
//!
//! Ancrage : à la création, un fil garde le texte des lignes commentées (`Thread::anchor`, lu
//! dans le fichier sur le disque). Après chaque correction, [`reanchor`] cherche ce texte dans
//! le fichier : le fil suit ses lignes si elles ont bougé, il est marqué **obsolète** s'il ne
//! les retrouve plus (ou si son fichier a quitté la changelist), et redevient ouvert s'il les
//! retrouve.
//!
//! Les fils des Changements (changes_threads.rs), hors review, suivent les mêmes règles : ils
//! passent par [`ThreadList`].

use super::state::{Review, Speaker, Thread, ThreadMessage, ThreadStatus};
use std::path::Path;

/// Ce qui porte des fils : une review, ou les Changements d'une conversation.
pub trait ThreadList {
    fn threads(&mut self) -> &mut Vec<Thread>;
    /// Numéro du dernier fil de l'utilisateur.
    fn last_comment(&mut self) -> &mut u32;

    fn find(&mut self, id: &str) -> Option<&mut Thread> {
        self.threads().iter_mut().find(|t| t.id.eq_ignore_ascii_case(id))
    }
}

impl ThreadList for Review {
    fn threads(&mut self) -> &mut Vec<Thread> {
        &mut self.threads
    }

    fn last_comment(&mut self) -> &mut u32 {
        &mut self.next_comment
    }
}

/// Lignes du fichier `root/path` (sans fin de ligne), ou `None` s'il n'existe pas.
pub fn file_lines(root: &Path, path: &str) -> Option<Vec<String>> {
    let bytes = std::fs::read(root.join(path)).ok()?;
    let text = String::from_utf8_lossy(&bytes).replace("\r\n", "\n");
    Some(text.split('\n').map(str::to_string).collect())
}

/// Texte des lignes `a..=b` (numérotées à partir de 1).
fn slice(lines: &[String], (a, b): (u32, u32)) -> Option<Vec<String>> {
    let (a, b) = (a.max(1) as usize, b as usize);
    (b >= a && b <= lines.len()).then(|| lines[a - 1..b].to_vec())
}

/// Garde le texte des lignes commentées des fils qui n'en ont pas encore.
pub fn fill_anchors(review: &mut Review, read: impl Fn(&str) -> Option<Vec<String>>) {
    for t in review.threads.iter_mut().filter(|t| t.anchor.is_empty()) {
        if let Some(range) = t.lines {
            if let Some(text) = read(&t.file).and_then(|l| slice(&l, range)) {
                t.anchor = text;
            }
        }
    }
}

/// Même ligne, aux espaces de fin près.
fn same(a: &str, b: &str) -> bool {
    a.trim_end() == b.trim_end()
}

/// Position (ligne de début, à partir de 1) de `anchor` dans `lines` la plus proche de `near`.
fn find(lines: &[String], anchor: &[String], near: u32) -> Option<u32> {
    find_by(lines, anchor, near, same)
}

/// [`find`], avec une autre comparaison des lignes.
pub fn find_by(lines: &[String], anchor: &[String], near: u32, same: impl Fn(&str, &str) -> bool) -> Option<u32> {
    if anchor.is_empty() || anchor.len() > lines.len() {
        return None;
    }
    (0..=lines.len() - anchor.len())
        .filter(|&i| anchor.iter().enumerate().all(|(k, a)| same(&lines[i + k], a)))
        .map(|i| i as u32 + 1)
        .min_by_key(|&start| start.abs_diff(near))
}

/// Ré-ancre les fils après un changement du code. `files` : chemins encore dans la changelist
/// cible ; `read` : lignes actuelles d'un fichier. Les fils résolus ne bougent pas. Renvoie
/// `true` si un fil a changé.
pub fn reanchor(list: &mut impl ThreadList, files: &[String], read: impl Fn(&str) -> Option<Vec<String>>) -> bool {
    let mut changed = false;
    for t in list.threads().iter_mut().filter(|t| t.status != ThreadStatus::Resolved) {
        let before = (t.lines, t.status);
        let in_changelist = files.iter().any(|f| f == &t.file);
        let found = match (t.lines, in_changelist) {
            (_, false) => None,
            // Fil sur le fichier entier : valable tant que le fichier est dans la changelist.
            (None, true) => Some(None),
            (Some(range), true) if t.anchor.is_empty() => Some(Some(range)),
            (Some((a, b)), true) => read(&t.file).and_then(|lines| find(&lines, &t.anchor, a)).map(|start| Some((start, start + (b - a)))),
        };
        match found {
            Some(lines) => {
                t.lines = lines;
                t.status = ThreadStatus::Open;
            }
            None => t.status = ThreadStatus::Obsolete,
        }
        changed |= before != (t.lines, t.status);
    }
    changed
}

/// Nouveau fil de l'utilisateur (`cN`), à transmettre à l'auteur.
pub fn add_comment(list: &mut impl ThreadList, file: &str, lines: Option<(u32, u32)>, text: &str, now: u64) -> String {
    *list.last_comment() += 1;
    let id = format!("c{}", list.last_comment());
    list.threads().push(Thread {
        id: id.clone(),
        file: file.to_string(),
        lines: lines.map(|(a, b)| (a.min(b), a.max(b))),
        messages: vec![ThreadMessage { speaker: Speaker::User, text: text.trim().to_string(), at: now }],
        pending_for_author: true,
        ..Default::default()
    });
    id
}

/// Réponse de l'utilisateur dans un fil : elle part chez l'auteur. `false` : fil inconnu.
pub fn reply(list: &mut impl ThreadList, id: &str, text: &str, now: u64) -> bool {
    let Some(t) = list.find(id) else { return false };
    t.messages.push(ThreadMessage { speaker: Speaker::User, text: text.trim().to_string(), at: now });
    t.pending_for_author = true;
    t.resolution_proposed = false;
    if t.status == ThreadStatus::Resolved {
        t.status = ThreadStatus::Open;
    }
    true
}

/// Marque qui propose la résolution dans sa réponse.
pub const PROPOSE_MARK: &str = "(résolution proposée)";

/// Message tapé chez l'auteur pour un fil : son dernier message de l'utilisateur.
pub fn author_prompt(t: &Thread) -> String {
    format!(
        "[Review #{}] {} — {}\n\n(Commentaire de l'utilisateur dans la review de ton travail. Réponds-lui, et corrige si tu le juges utile. Si le point te semble réglé, termine ta réponse par « {PROPOSE_MARK} ».)",
        t.id,
        t.location(),
        last_comment(t)
    )
}

/// Dernier message de l'utilisateur dans un fil.
pub fn last_comment(t: &Thread) -> &str {
    t.messages.iter().rev().find(|m| m.speaker == Speaker::User).map_or("", |m| m.text.as_str())
}

pub fn record_author_reply(list: &mut impl ThreadList, id: &str, reply: &str, now: u64) -> bool {
    let Some(t) = list.find(id) else { return false };
    let mut text = reply.trim().to_string();
    let prefixes = [format!("[Review #{}]", t.id), format!("[Changements #{}]", t.id)];
    if let Some(rest) = prefixes.iter().find_map(|p| text.strip_prefix(p)) {
        text = rest.trim_start_matches([' ', ':', '—', '-']).trim().to_string();
    }
    let (rest, proposed) = strip_propose_mark(&text);
    if proposed {
        text = rest.trim().to_string();
    }
    t.messages.push(ThreadMessage { speaker: Speaker::Author, text, at: now });
    t.pending_for_author = false;
    t.pending_for_reviewer = true;
    t.resolution_proposed = proposed;
    true
}

/// `text` sans les occurrences de [`PROPOSE_MARK`], casse ignorée, et s'il y en avait.
fn strip_propose_mark(text: &str) -> (String, bool) {
    let n = PROPOSE_MARK.chars().count();
    let mut out = String::with_capacity(text.len());
    let mut found = false;
    let mut chars = text.char_indices().peekable();
    while let Some(&(i, c)) = chars.peek() {
        let at_mark = text[i..].chars().take(n).flat_map(char::to_lowercase).eq(PROPOSE_MARK.chars());
        if at_mark {
            found = true;
            for _ in 0..n {
                chars.next();
            }
        } else {
            out.push(c);
            chars.next();
        }
    }
    (out, found)
}

/// Résout ou rouvre un fil (seul l'utilisateur résout).
pub fn set_resolved(list: &mut impl ThreadList, id: &str, resolved: bool) -> bool {
    let Some(t) = list.find(id) else { return false };
    t.status = if resolved { ThreadStatus::Resolved } else { ThreadStatus::Open };
    if !resolved {
        t.resolution_proposed = false;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lines(s: &str) -> Vec<String> {
        s.split('\n').map(str::to_string).collect()
    }

    fn review_with(file: &str, range: (u32, u32), content: &str) -> Review {
        let mut r = Review::default();
        add_comment(&mut r, file, Some(range), "pourquoi ?", 1);
        fill_anchors(&mut r, |_| Some(lines(content)));
        r
    }

    #[test]
    fn anchor_follows_shifted_lines() {
        let mut r = review_with("a.rs", (2, 3), "x\nfn f() {\n  1\n}");
        assert_eq!(r.threads[0].anchor, vec!["fn f() {", "  1"]);
        // Deux lignes ajoutées au-dessus.
        let changed = reanchor(&mut r, &["a.rs".into()], |_| Some(lines("// a\n// b\nx\nfn f() {\n  1\n}")));
        assert!(changed);
        assert_eq!(r.threads[0].lines, Some((4, 5)));
        assert_eq!(r.threads[0].status, ThreadStatus::Open);
        // Rien n'a bougé : pas de changement.
        assert!(!reanchor(&mut r, &["a.rs".into()], |_| Some(lines("// a\n// b\nx\nfn f() {\n  1\n}"))));
    }

    #[test]
    fn modified_content_makes_thread_obsolete_then_revives() {
        let mut r = review_with("a.rs", (2, 2), "x\nlet a = 1;\ny");
        reanchor(&mut r, &["a.rs".into()], |_| Some(lines("x\nlet a = 2;\ny")));
        assert_eq!(r.threads[0].status, ThreadStatus::Obsolete);
        assert_eq!(r.threads[0].lines, Some((2, 2)));
        reanchor(&mut r, &["a.rs".into()], |_| Some(lines("x\ny\nlet a = 1;  ")));
        assert_eq!(r.threads[0].status, ThreadStatus::Open);
        assert_eq!(r.threads[0].lines, Some((3, 3)));
    }

    #[test]
    fn deleted_file_or_left_changelist() {
        let mut r = review_with("a.rs", (1, 1), "x");
        reanchor(&mut r, &["a.rs".into()], |_| None);
        assert_eq!(r.threads[0].status, ThreadStatus::Obsolete);
        let mut r = review_with("a.rs", (1, 1), "x");
        reanchor(&mut r, &[], |_| Some(lines("x")));
        assert_eq!(r.threads[0].status, ThreadStatus::Obsolete);
        // Fil sur le fichier entier (binaire, fichier supprimé…) : tant qu'il est dans la changelist.
        let mut r = Review::default();
        add_comment(&mut r, "img.uasset", None, "?", 1);
        reanchor(&mut r, &["img.uasset".into()], |_| None);
        assert_eq!(r.threads[0].status, ThreadStatus::Open);
    }

    #[test]
    fn nearest_match_wins_and_resolved_untouched() {
        let mut r = review_with("a.rs", (5, 5), "a\nb\nc\nd\n}\ne");
        reanchor(&mut r, &["a.rs".into()], |_| Some(lines("}\na\nb\nc\nd\ne\n}")));
        assert_eq!(r.threads[0].lines, Some((7, 7)));
        set_resolved(&mut r, "c1", true);
        reanchor(&mut r, &[], |_| None);
        assert_eq!(r.threads[0].status, ThreadStatus::Resolved);
    }

    #[test]
    fn comment_reply_and_proposed_resolution() {
        let mut r = Review::default();
        let id = add_comment(&mut r, "a.rs", Some((9, 3)), "  Renomme ça. ", 1);
        assert_eq!(id, "c1");
        assert_eq!(r.threads[0].lines, Some((3, 9)));
        let p = author_prompt(&r.threads[0]);
        assert!(p.starts_with("[Review #c1] a.rs:3-9 — Renomme ça."));
        assert!(record_author_reply(&mut r, "c1", "[Review #c1] : Fait, renommé en `total`. (résolution proposée)", 2));
        let t = &r.threads[0];
        assert_eq!(t.messages[1].text, "Fait, renommé en `total`.");
        assert!(t.resolution_proposed && !t.pending_for_author);
        assert_eq!(t.status, ThreadStatus::Open);
        set_resolved(&mut r, "c1", true);
        assert!(reply(&mut r, "c1", "En fait non", 3));
        assert_eq!(r.threads[0].status, ThreadStatus::Open);
        assert!(r.threads[0].pending_for_author && !r.threads[0].resolution_proposed);
        assert!(!reply(&mut r, "c9", "?", 3));
        assert!(!record_author_reply(&mut r, "c9", "?", 4));
        assert!(!set_resolved(&mut r, "c9", true));
    }

    #[test]
    fn propose_mark_ignores_case() {
        assert_eq!(strip_propose_mark("Fait. (Résolution Proposée)"), ("Fait. ".to_string(), true));
        assert_eq!(strip_propose_mark("Fait, sans marque."), ("Fait, sans marque.".to_string(), false));
    }
}

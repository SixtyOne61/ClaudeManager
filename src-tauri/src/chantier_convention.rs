//! Convention d'en-tête des tickets du Chantier, écrite dans le projet (ADR 0011).
//!
//! Le Chantier lit `Status:` et `Blocked by:` en tête des tickets (voir chantier.rs). Pour que
//! les agents qui écrivent les tickets suivent ce format, l'app peut installer un bloc balisé
//! dans `docs/agents/issue-tracker.md` (lu par les skills qui créent les tickets), sinon dans
//! `CLAUDE.md`. Seulement sur action explicite, entre les balises, fins de ligne gardées ; en
//! p4 le fichier est ouvert dans la changelist par défaut, en git il est seulement écrit.

use crate::review::agents::{VcsAction, VcsReport, P4};
use crate::ui_error::ui_err;
use serde::Serialize;
use serde_json::json;
use std::path::Path;

/// Version du bloc : à augmenter à chaque changement de [`BODY`] (les projets le mettent à jour).
const VERSION: u32 = 1;
const OPEN: &str = "<!-- claude-manager:chantier:v";
const CLOSE: &str = "<!-- /claude-manager:chantier -->";
const TRACKER: &str = "docs/agents/issue-tracker.md";
const CLAUDE_MD: &str = "CLAUDE.md";

/// Texte du bloc, entre les balises (en anglais : lu par les agents de tous les projets).
const BODY: &str = "## Ticket header (read by Claude Manager)

Claude Manager reads the header of each ticket (the lines before the first `## ` heading) to show progress and to run ticket queues unattended. Keep it machine-readable:

- One field per line, nothing else on the line:
  ```
  Status: ready-for-agent
  Blocked by: 02, 03
  ```
- `Status:` holds exactly one of `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `claimed`, `done`, `resolved`, `wontfix`. No comment, date or other field after it.
- `Blocked by:` lists ticket numbers of the same feature, separated by commas, or `none`. Explain dependencies in the ticket body, not on this line.
- Any other header field (`Spec:`, `Type:`…) goes on its own line.
- When starting a ticket, set `Status: claimed`; when it is finished, set `Status: done`.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ConventionState {
    Missing,
    Outdated,
    Current,
}

/// Où la convention est (ou serait) écrite, et si elle y est à jour.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Convention {
    /// Chemin relatif au projet.
    pub path: String,
    pub state: ConventionState,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Installed {
    pub path: String,
    pub vcs: VcsReport,
}

/// Fichier cible : `docs/agents/issue-tracker.md` s'il existe, sinon `CLAUDE.md`.
fn target(project: &Path) -> &'static str {
    if project.join(TRACKER).is_file() {
        TRACKER
    } else {
        CLAUDE_MD
    }
}

fn eol_of(text: &str) -> &'static str {
    if text.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    }
}

/// Bloc complet, balises comprises, avec les fins de ligne `eol`.
fn block(eol: &str) -> String {
    format!("{OPEN}{VERSION} -->\n{BODY}\n{CLOSE}").replace('\n', eol)
}

/// Bloc présent : plage d'octets (balises comprises). `Err` : balise ouvrante sans fermante.
fn find_block(text: &str) -> Result<Option<(usize, usize)>, ()> {
    let Some(start) = text.find(OPEN) else { return Ok(None) };
    let end = text[start..].find(CLOSE).ok_or(())?;
    Ok(Some((start, start + end + CLOSE.len())))
}

fn state_of(text: &str) -> ConventionState {
    match find_block(text) {
        Ok(Some((s, e))) if text[s..e] == block(eol_of(text)) => ConventionState::Current,
        Ok(Some(_)) => ConventionState::Outdated,
        // Bloc entamé mais pas fermé : à réparer à la main (voir `install`), signalé comme ancien.
        Err(()) => ConventionState::Outdated,
        Ok(None) => ConventionState::Missing,
    }
}

/// État de la convention dans le projet.
pub fn check(project: &Path) -> Convention {
    let rel = target(project);
    let state = std::fs::read_to_string(project.join(rel)).map(|t| state_of(&t)).unwrap_or(ConventionState::Missing);
    Convention { path: rel.to_string(), state }
}

/// Contenu du fichier avec le bloc à jour : remplacé entre ses balises, sinon ajouté à la fin.
/// `None` : balise ouvrante sans fermante.
fn render(existing: Option<&str>) -> Option<String> {
    let text = existing.unwrap_or("");
    let eol = eol_of(text);
    let fresh = block(eol);
    match find_block(text).ok()? {
        Some((s, e)) => Some(format!("{}{fresh}{}", &text[..s], &text[e..])),
        None if text.trim().is_empty() => Some(format!("{fresh}{eol}")),
        None => {
            let body = text.trim_end_matches(['\r', '\n']);
            Some(format!("{body}{eol}{eol}{fresh}{eol}"))
        }
    }
}

fn write_failed(path: &Path, detail: impl ToString) -> String {
    ui_err("chantier.conventionWriteFailed", json!({ "path": path.to_string_lossy(), "detail": detail.to_string() }))
}

fn p4_failed(detail: String) -> String {
    ui_err("chantier.conventionP4Failed", json!({ "detail": detail }))
}

/// Installe ou met à jour le bloc. En p4 (`p4` donné) : `p4 edit` avant de modifier un fichier
/// suivi (déjà ouvert : il reste dans sa changelist), `p4 add` après une création.
pub fn install(project: &Path, p4: Option<&dyn P4>) -> Result<Installed, String> {
    let rel = target(project);
    let path = project.join(rel);
    let existing = match std::fs::read_to_string(&path) {
        Ok(t) => Some(t),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(write_failed(&path, e)),
    };
    let Some(content) = render(existing.as_deref()) else {
        return Err(ui_err("chantier.conventionMalformed", json!({ "path": rel })));
    };
    let mut vcs = VcsReport::default();
    if existing.as_deref() == Some(content.as_str()) {
        return Ok(Installed { path: rel.to_string(), vcs });
    }
    let action = |verb: &str| VcsAction { verb: verb.to_string(), path: path.to_string_lossy().into_owned() };
    if let (Some(_), Some(p4)) = (&existing, p4) {
        let st = p4.state(&path).map_err(p4_failed)?;
        if st.tracked && st.opened.is_none() {
            p4.open("edit", &path).map_err(p4_failed)?;
            vcs.actions.push(action("edit"));
        }
    }
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| write_failed(&path, e))?;
    }
    std::fs::write(&path, content.as_bytes()).map_err(|e| write_failed(&path, e))?;
    if let (None, Some(p4)) = (&existing, p4) {
        match p4.open("add", &path) {
            Ok(()) => vcs.actions.push(action("add")),
            Err(e) => vcs.error = Some(e),
        }
    }
    Ok(Installed { path: rel.to_string(), vcs })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn appended_then_current_then_untouched() {
        let text = "# Tracker\n\nSome rules.\n\n";
        let out = render(Some(text)).unwrap();
        assert!(out.starts_with("# Tracker\n\nSome rules.\n\n<!-- claude-manager:chantier:v1 -->\n"));
        assert!(out.ends_with(&format!("{CLOSE}\n")));
        assert_eq!(state_of(text), ConventionState::Missing);
        assert_eq!(state_of(&out), ConventionState::Current);
        assert_eq!(render(Some(&out)).unwrap(), out);
    }

    #[test]
    fn empty_file_gets_block_only() {
        assert_eq!(render(None).unwrap(), format!("{}\n", block("\n")));
    }

    #[test]
    fn crlf_kept() {
        let out = render(Some("# T\r\nrule\r\n")).unwrap();
        assert!(!out.replace("\r\n", "").contains('\n'), "{out:?}");
        assert_eq!(state_of(&out), ConventionState::Current);
    }

    #[test]
    fn outdated_block_replaced_in_place() {
        let text = format!("before\n\n{OPEN}0 -->\nold rules\n{CLOSE}\n\nafter\n");
        assert_eq!(state_of(&text), ConventionState::Outdated);
        let out = render(Some(&text)).unwrap();
        assert_eq!(out, format!("before\n\n{}\n\nafter\n", block("\n")));
    }

    #[test]
    fn unclosed_block_refused() {
        let text = format!("x\n{OPEN}1 -->\nhalf\n");
        assert_eq!(state_of(&text), ConventionState::Outdated);
        assert_eq!(render(Some(&text)), None);
    }

    #[test]
    fn target_prefers_issue_tracker() {
        let tmp = tempfile::tempdir().unwrap();
        assert_eq!(check(tmp.path()), Convention { path: "CLAUDE.md".into(), state: ConventionState::Missing });
        std::fs::create_dir_all(tmp.path().join("docs/agents")).unwrap();
        std::fs::write(tmp.path().join(TRACKER), "# Tracker\n").unwrap();
        assert_eq!(check(tmp.path()).path, TRACKER);
        install(tmp.path(), None).unwrap();
        assert_eq!(check(tmp.path()).state, ConventionState::Current);
        assert!(!tmp.path().join(CLAUDE_MD).exists());
    }

    struct FakeP4 {
        tracked: bool,
        log: RefCell<Vec<String>>,
    }

    impl P4 for FakeP4 {
        fn state(&self, _: &Path) -> Result<crate::vcs::p4::FileState, String> {
            Ok(crate::vcs::p4::FileState { tracked: self.tracked, opened: None })
        }
        fn open(&self, verb: &str, path: &Path) -> Result<(), String> {
            self.log.borrow_mut().push(format!("{verb} exists={}", path.exists()));
            Ok(())
        }
        fn move_to(&self, _: &Path, _: &Path) -> Result<(), String> {
            unreachable!()
        }
        fn revert(&self, _: &Path) -> Result<(), String> {
            unreachable!()
        }
    }

    #[test]
    fn p4_add_new_edit_tracked() {
        let tmp = tempfile::tempdir().unwrap();
        let p4 = FakeP4 { tracked: false, log: RefCell::default() };
        let out = install(tmp.path(), Some(&p4)).unwrap();
        assert_eq!(*p4.log.borrow(), ["add exists=true"]);
        assert_eq!(out.vcs.actions[0].verb, "add");

        let p4 = FakeP4 { tracked: true, log: RefCell::default() };
        std::fs::write(tmp.path().join(CLAUDE_MD), "# Project\n").unwrap();
        install(tmp.path(), Some(&p4)).unwrap();
        assert_eq!(*p4.log.borrow(), ["edit exists=true"]);

        // Déjà à jour : rien n'est ouvert.
        let p4 = FakeP4 { tracked: true, log: RefCell::default() };
        let out = install(tmp.path(), Some(&p4)).unwrap();
        assert!(p4.log.borrow().is_empty() && out.vcs.actions.is_empty());
    }
}

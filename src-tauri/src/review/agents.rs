//! Reviewers spécialisés : les agents de Claude Code qu'on peut choisir par
//! `/pair-review <nom>`. Voir `.scratch/reviewers-specialises/spec.md`.
//!
//! Sources :
//! - `~/.claude/agents/*.md` (`$CLAUDE_CONFIG_DIR/agents` s'il est défini) : agents personnels ;
//! - `.claude/agents/*.md` du dossier de la conversation et de ses parents jusqu'à la racine
//!   du dépôt ([`commands_list::project_dirs`]) : agents du projet, le plus proche gagnant.
//!
//! Comme dans Claude Code, un agent du projet masque l'agent personnel de même nom. Ni les
//! agents intégrés de Claude Code ni ceux des plugins ne sont des reviewers.
//!
//! Lecture seule et tolérante : un fichier en erreur est listé avec son erreur, les autres
//! sont lus normalement.

use crate::commands_list::{self, parse_frontmatter};
use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// Emplacement d'un agent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Location {
    /// `.claude/agents/` du projet (versionné, partagé avec l'équipe).
    Project,
    /// `~/.claude/agents/`.
    Personal,
}

/// Fichier d'agent inutilisable (Claude Code ne le chargerait pas).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum AgentError {
    /// Fichier illisible (droits, encodage…).
    Unreadable,
    /// Pas d'en-tête `---` au début du fichier.
    MissingHeader,
    /// En-tête ouvert mais jamais fermé.
    InvalidHeader,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewerAgent {
    /// `name:` de l'en-tête, à défaut le nom du fichier sans `.md`.
    pub name: String,
    /// `description:` sur une ligne (vide si absente).
    pub description: String,
    /// `model:` de l'en-tête ; `None` : modèle des réglages Review.
    pub model: Option<String>,
    pub location: Location,
    pub path: String,
    /// Agent personnel masqué par un agent du projet de même nom.
    pub masked: bool,
    pub error: Option<AgentError>,
}

impl ReviewerAgent {
    /// Proposé dans le menu de `/pair-review` : ni masqué ni en erreur.
    pub fn usable(&self) -> bool {
        !self.masked && self.error.is_none()
    }
}

/// État de l'en-tête `---` … `---` au début du texte.
fn header_error(text: &str) -> Option<AgentError> {
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    let mut lines = text.lines();
    if lines.next().map(str::trim_end) != Some("---") {
        return Some(AgentError::MissingHeader);
    }
    if lines.any(|l| l.trim_end() == "---") {
        None
    } else {
        Some(AgentError::InvalidHeader)
    }
}

/// Lit un fichier d'agent ; ne plante jamais.
pub fn read_agent(path: &Path, location: Location) -> ReviewerAgent {
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let mut agent = ReviewerAgent {
        name: stem,
        description: String::new(),
        model: None,
        location,
        path: path.to_string_lossy().into_owned(),
        masked: false,
        error: None,
    };
    let text = match std::fs::read_to_string(path) {
        Ok(t) => t,
        Err(_) => {
            agent.error = Some(AgentError::Unreadable);
            return agent;
        }
    };
    if let Some(e) = header_error(&text) {
        agent.error = Some(e);
        return agent;
    }
    let fm = parse_frontmatter(&text);
    if let Some(n) = fm.name {
        agent.name = n;
    }
    agent.description = fm.description.as_deref().map(commands_list::one_line).unwrap_or_default();
    agent.model = fm.model;
    agent
}

/// Agents `*.md` d'un dossier, triés par nom de fichier. Dossier absent : rien.
fn scan_dir(dir: &Path, location: Location) -> Vec<ReviewerAgent> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|x| x.eq_ignore_ascii_case("md")))
        .collect();
    files.sort();
    files.iter().map(|p| read_agent(p, location)).collect()
}

/// Reviewers possibles pour une conversation dans `cwd` : les agents personnels de
/// `claude_dir/agents`, puis ceux du projet. Seuls les agents lisibles comptent pour les
/// doublons : un fichier en erreur est listé mais ne masque rien.
pub fn discover(claude_dir: &Path, cwd: Option<&Path>) -> Vec<ReviewerAgent> {
    let mut project: Vec<ReviewerAgent> = Vec::new();
    let mut project_names: HashSet<String> = HashSet::new();
    if let Some(cwd) = cwd {
        // Du plus proche au plus lointain : le premier nom vu gagne.
        for dir in commands_list::project_dirs(cwd) {
            for a in scan_dir(&dir.join(".claude").join("agents"), Location::Project) {
                if a.error.is_some() || project_names.insert(a.name.clone()) {
                    project.push(a);
                }
            }
        }
    }
    let mut personal = scan_dir(&claude_dir.join("agents"), Location::Personal);
    for a in personal.iter_mut() {
        a.masked = a.error.is_none() && project_names.contains(&a.name);
    }
    personal.sort_by(|a, b| a.name.cmp(&b.name));
    project.sort_by(|a, b| a.name.cmp(&b.name));
    personal.extend(project);
    personal
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn usable(a: &ReviewerAgent) -> bool {
        !a.masked && a.error.is_none()
    }

    fn find<'a>(list: &'a [ReviewerAgent], name: &str, loc: Location) -> &'a ReviewerAgent {
        list.iter().find(|a| a.name == name && a.location == loc).unwrap_or_else(|| panic!("{name} absent de {list:?}"))
    }

    #[test]
    fn full_header() {
        let tmp = tempfile::tempdir().unwrap();
        let f = tmp.path().join("securite.md");
        write(&f, "---\nname: securite\ndescription: >\n  Relit les failles\ntools: Read, Grep, Glob\nmodel: opus\ncolor: red\n---\n\nTu es un expert sécurité.\n");
        let a = read_agent(&f, Location::Project);
        assert_eq!(a.name, "securite");
        assert_eq!(a.description, "Relit les failles");
        assert_eq!(a.model.as_deref(), Some("opus"));
        assert_eq!(a.location, Location::Project);
        assert_eq!(a.path, f.to_string_lossy());
        assert!(a.error.is_none() && !a.masked && usable(&a));
    }

    #[test]
    fn name_from_file_and_no_model() {
        let tmp = tempfile::tempdir().unwrap();
        let f = tmp.path().join("perfs.md");
        write(&f, "\u{feff}---\r\ndescription: \"Performances\"\r\n---\r\nCorps\r\n");
        let a = read_agent(&f, Location::Personal);
        assert_eq!(a.name, "perfs");
        assert_eq!(a.description, "Performances");
        assert_eq!(a.model, None);
        assert!(a.error.is_none());
    }

    #[test]
    fn invalid_or_missing_header() {
        let tmp = tempfile::tempdir().unwrap();
        let f = tmp.path().join("ouvert.md");
        write(&f, "---\nname: autre\ndescription: x\n");
        let a = read_agent(&f, Location::Project);
        assert_eq!(a.error, Some(AgentError::InvalidHeader));
        assert_eq!(a.name, "ouvert");
        assert!(!usable(&a));
        let f = tmp.path().join("nu.md");
        write(&f, "Juste un prompt\n");
        assert_eq!(read_agent(&f, Location::Project).error, Some(AgentError::MissingHeader));
        let a = read_agent(&tmp.path().join("absent.md"), Location::Project);
        assert_eq!(a.error, Some(AgentError::Unreadable));
        assert_eq!(a.name, "absent");
    }

    #[test]
    fn unreadable_file_does_not_stop_others() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("claude/agents");
        write(&dir.join("bon.md"), "---\nname: bon\ndescription: ok\n---\n");
        std::fs::write(dir.join("binaire.md"), [0xff, 0xfe, 0x00, 0xc3]).unwrap();
        let list = discover(&tmp.path().join("claude"), None);
        assert_eq!(list.len(), 2);
        assert_eq!(find(&list, "binaire", Location::Personal).error, Some(AgentError::Unreadable));
        assert!(usable(find(&list, "bon", Location::Personal)));
    }

    #[test]
    fn non_md_files_and_subdirs_ignored() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("agents");
        write(&dir.join("a.md"), "---\nname: a\ndescription: x\n---\n");
        write(&dir.join("b.txt"), "---\nname: b\ndescription: x\n---\n");
        write(&dir.join("notes.md.bak"), "---\nname: c\ndescription: x\n---\n");
        std::fs::create_dir_all(dir.join("dossier.md")).unwrap();
        let list = discover(tmp.path(), None);
        assert_eq!(list.iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), vec!["a"]);
    }

    #[test]
    fn project_masks_personal_and_nearest_wins() {
        let tmp = tempfile::tempdir().unwrap();
        let claude = tmp.path().join("claude");
        write(&claude.join("agents/securite.md"), "---\nname: securite\ndescription: perso\n---\n");
        write(&claude.join("agents/perso.md"), "---\nname: perso\ndescription: seul\n---\n");
        let repo = tmp.path().join("repo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        let sub = repo.join("app");
        write(&repo.join(".claude/agents/securite.md"), "---\nname: securite\ndescription: racine\n---\n");
        write(&repo.join(".claude/agents/unreal.md"), "---\nname: unreal\ndescription: racine\n---\n");
        // Nom de fichier différent, même `name:` : c'est le nom qui compte.
        write(&sub.join(".claude/agents/sec.md"), "---\nname: securite\ndescription: proche\nmodel: sonnet\n---\n");
        // Au-dessus de la racine du dépôt : ignoré.
        write(&tmp.path().join(".claude/agents/dehors.md"), "---\nname: dehors\ndescription: x\n---\n");

        let list = discover(&claude, Some(&sub));
        let summary: Vec<(&str, Location, bool)> = list.iter().map(|a| (a.name.as_str(), a.location, a.masked)).collect();
        assert_eq!(
            summary,
            vec![
                ("perso", Location::Personal, false),
                ("securite", Location::Personal, true),
                ("securite", Location::Project, false),
                ("unreal", Location::Project, false),
            ]
        );
        let sec = find(&list, "securite", Location::Project);
        assert_eq!(sec.description, "proche");
        assert_eq!(sec.model.as_deref(), Some("sonnet"));
    }

    #[test]
    fn erroneous_project_agent_masks_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        let claude = tmp.path().join("claude");
        write(&claude.join("agents/securite.md"), "---\nname: securite\ndescription: perso\n---\n");
        let proj = tmp.path().join("proj");
        write(&proj.join(".claude/agents/securite.md"), "pas d'en-tête");
        let list = discover(&claude, Some(&proj));
        assert!(usable(find(&list, "securite", Location::Personal)));
        assert_eq!(find(&list, "securite", Location::Project).error, Some(AgentError::MissingHeader));
    }

    #[test]
    fn missing_dirs_give_nothing() {
        let tmp = tempfile::tempdir().unwrap();
        assert!(discover(&tmp.path().join("absent"), Some(&tmp.path().join("ailleurs"))).is_empty());
        assert!(discover(&tmp.path().join("absent"), None).is_empty());
    }

    #[test]
    fn claude_config_dir_is_used() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let custom = tmp.path().join("config-claude");
        write(&home.join(".claude/agents/maison.md"), "---\nname: maison\ndescription: x\n---\n");
        write(&custom.join("agents/perso.md"), "---\nname: perso\ndescription: x\n---\n");
        let dir = crate::config::claude_dir_from(Some(custom.clone().into_os_string()), home.clone());
        assert_eq!(dir, custom);
        assert_eq!(discover(&dir, None).iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), vec!["perso"]);
        let dir = crate::config::claude_dir_from(None, home.clone());
        assert_eq!(discover(&dir, None).iter().map(|a| a.name.as_str()).collect::<Vec<_>>(), vec!["maison"]);
        assert_eq!(crate::config::claude_dir_from(Some("".into()), home.clone()), home.join(".claude"));
    }
}

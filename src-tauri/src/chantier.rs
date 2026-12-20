//! Module Chantier : avancement du travail découpé sous `.scratch/` d'un projet (voir
//! GLOSSARY.md, « Chantier », « Lot », « Ticket », et `.scratch/chantier/spec.md`).
//!
//! L'app lit `.scratch/*/` sans jamais l'écrire : c'est Claude qui change les lignes
//! `Status:`. Seule exception, à la demande : un dossier qui n'est pas un lot (ni spec ni
//! ticket, voir [`strays`]) peut être mis à la Corbeille depuis la vue. Chaque sous-dossier est un **lot** (une phase si son nom commence par `phase-`,
//! sinon une feature) ; ses tickets sont les fichiers `issues/NN-*.md`. Seules les lignes
//! d'en-tête d'un ticket (avant le premier `## `) sont lues : `Status:` et `Blocked by:` (ou
//! `Depends on:`), une par ligne ou plusieurs sur la même ligne séparées par `·`.
//!
//! Lien ticket ↔ conversation (`ProjectBoard::conversations`) : ajouté par l'interface quand
//! une conversation est lancée pour un ticket (src/modules/chantier/links.ts) ; ici, la suite
//! d'un hand off remplace sa parente ([`replace_conversation`], appelé par `handoff::apply`) et
//! une conversation qui n'existe plus est retirée ([`prune_links`], appelé par
//! `config::prune_conversations`). Le passage *en cours* d'un ticket par sa conversation liée
//! est calculé par l'interface, qui connaît l'état des conversations.

use serde::{Deserialize, Serialize};
use std::path::Path;

/// Réglages du module Chantier (`Config::modules.chantier`).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct ChantierSettings {
    /// Module activé (désactivé par défaut) : vue Chantier et ses points d'entrée.
    pub enabled: bool,
    /// Modèle du premier message d'un ticket lancé (`{ticket}`, `{spec}`, `{title}`, `{lot}`) ;
    /// absent : modèle par défaut de l'interface, dans sa langue.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub template: Option<String>,
    /// Options par défaut d'une nouvelle file de tickets (absentes : défauts de l'interface,
    /// voir src/modules/chantier/queue.ts).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub queue: Option<QueueOptions>,
}

/// Options d'une file de tickets ; une option absente prend la valeur par défaut de l'interface.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct QueueOptions {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub commit: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub skip_human: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resume_after_limit: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub step_by_step: Option<bool>,
    /// Review avant le commit ; absente : aucune.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub review: Option<QueueReview>,
}

/// Reviewer d'une file de tickets : `agent` absent ou null : reviewer de base.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct QueueReview {
    pub agent: Option<String>,
}

/// Données du Chantier propres à un projet (`ProjectPrefs::chantier`), écrites par l'interface.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct ProjectBoard {
    /// Section qui reçoit les conversations lancées depuis un lot : dossier du lot (sous
    /// `.scratch/`) → identifiant de la section. Renommée ou déplacée, elle reste la cible.
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub sections: std::collections::BTreeMap<String, String>,
    /// Conversations lancées pour chaque ticket (chemin relatif du ticket), de la plus ancienne
    /// à la dernière. Gardées une fois le ticket fait.
    #[serde(skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub conversations: std::collections::BTreeMap<String, Vec<String>>,
}

impl ProjectBoard {
    pub fn is_empty(&self) -> bool {
        self.sections.is_empty() && self.conversations.is_empty()
    }
}

/// Hand off : dans le lien de chaque ticket, la suite prend la place de la parente (sans
/// doublon si elle y était déjà).
pub fn replace_conversation(cfg: &mut crate::config::Config, parent: &str, successor: &str) {
    for prefs in cfg.projects.values_mut() {
        for ids in prefs.chantier.conversations.values_mut() {
            if !ids.iter().any(|id| id == parent) {
                continue;
            }
            ids.retain(|id| id != successor);
            for id in ids.iter_mut().filter(|id| *id == parent) {
                *id = successor.to_string();
            }
            let mut seen = std::collections::HashSet::new();
            ids.retain(|id| seen.insert(id.clone()));
        }
    }
}

/// Retire des liens ticket ↔ conversation les conversations que `keep` refuse (supprimées ou
/// mises à la Corbeille) ; un ticket sans conversation restante quitte la liste. Renvoie
/// `true` si quelque chose a changé.
pub fn prune_links(cfg: &mut crate::config::Config, keep: impl Fn(&str) -> bool) -> bool {
    let mut changed = false;
    for prefs in cfg.projects.values_mut() {
        let links = &mut prefs.chantier.conversations;
        for ids in links.values_mut() {
            let before = ids.len();
            ids.retain(|id| keep(id));
            changed |= ids.len() != before;
        }
        let before = links.len();
        links.retain(|_, ids| !ids.is_empty());
        changed |= links.len() != before;
    }
    changed
}

/// Ticket d'où vient un futur prompt (« Mettre en futur prompt » ou lancement direct) : son
/// lancement range la conversation dans la section du lot.
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct TicketRef {
    /// Dossier du lot sous `.scratch/`.
    pub lot: String,
    /// Titre du lot : nom de la section créée pour lui.
    pub lot_title: String,
    /// Chemin relatif du ticket.
    pub ticket: String,
}

/// Dossier du chantier, à la racine du projet.
pub const SCRATCH: &str = ".scratch";

/// Nature d'un lot, d'après le nom de son dossier.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LotKind {
    Phase,
    Feature,
}

/// Groupe d'affichage d'un ticket, tiré de sa ligne `Status:`.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum TicketGroup {
    Todo,
    InProgress,
    Done,
    /// Barré, affiché avec les faits, hors du calcul de progression.
    Wontfix,
}

/// Un ticket : `.scratch/<lot>/issues/NN-<slug>.md`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Ticket {
    /// Numéro `NN` en tête du nom de fichier.
    pub number: u32,
    pub title: String,
    /// Chemin relatif au projet, avec des `/`.
    pub path: String,
    /// Valeur brute de la ligne `Status:` (absente : pas de ligne).
    pub status: Option<String>,
    /// Statut absent de la liste connue (à afficher brut, en petit).
    pub unknown_status: bool,
    pub group: TicketGroup,
    /// Numéros cités par `Blocked by:` (`all` : tous les autres tickets du lot), triés.
    pub blocked_by: Vec<u32>,
    /// Un ticket cité qui existe n'est ni fait ni `wontfix`.
    pub blocked: bool,
}

/// Un lot : un dossier `.scratch/<dir>/`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Lot {
    /// Nom du dossier sous `.scratch/`.
    pub dir: String,
    pub kind: LotKind,
    pub title: String,
    /// Chemin relatif au projet de `spec.md`, s'il existe.
    pub spec: Option<String>,
    /// Tickets triés par numéro.
    pub tickets: Vec<Ticket>,
}

/// Lots du `.scratch/` de `project`, triés par dossier. Liste vide : pas de chantier (pas de
/// `.scratch/`, ou aucun lot).
pub fn read(project: &Path) -> Vec<Lot> {
    let mut dirs = scratch_dirs(project, true);
    dirs.sort_by_key(|d| d.to_lowercase());
    dirs.into_iter().map(|dir| read_lot(project, dir)).collect()
}

/// Sous-dossiers non cachés de `.scratch/` qui sont des lots (`lots` : une `spec.md` ou au
/// moins un ticket), ou ceux qui n'en sont pas (notes, audits…).
fn scratch_dirs(project: &Path, lots: bool) -> Vec<String> {
    let scratch = project.join(SCRATCH);
    let Ok(entries) = std::fs::read_dir(&scratch) else { return Vec::new() };
    entries
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_dir()).unwrap_or(false))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|name| !name.starts_with('.') && is_lot(&scratch.join(name)) == lots)
        .collect()
}

/// Dossier de `.scratch/` qui n'est pas un lot (ni `spec.md` ni ticket : notes, audit…),
/// proposé au nettoyage dans la vue Chantier.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Stray {
    /// Nom du dossier sous `.scratch/`.
    pub dir: String,
    /// Ses fichiers, chemins relatifs au dossier avec des `/`, triés.
    pub files: Vec<String>,
}

/// Dossiers de `.scratch/` qui ne sont pas des lots (les dossiers cachés sont ignorés), triés.
pub fn strays(project: &Path) -> Vec<Stray> {
    let scratch = project.join(SCRATCH);
    let mut out: Vec<Stray> = scratch_dirs(project, false)
        .into_iter()
        .map(|dir| {
            let mut files = Vec::new();
            list_files(&scratch.join(&dir), "", &mut files);
            files.sort();
            Stray { dir, files }
        })
        .collect();
    out.sort_by_key(|s| s.dir.to_lowercase());
    out
}

fn list_files(dir: &Path, prefix: &str, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let Ok(name) = e.file_name().into_string() else { continue };
        let rel = format!("{prefix}{name}");
        match e.file_type() {
            Ok(t) if t.is_dir() => list_files(&e.path(), &format!("{rel}/"), out),
            Ok(_) => out.push(rel),
            Err(_) => {}
        }
    }
}

/// Chemin absolu d'un dossier de `.scratch/` qui n'est pas un lot, pour le mettre à la
/// Corbeille. None : nom invalide, dossier absent, ou c'est un lot (spec ou ticket apparu).
pub fn stray_path(project: &Path, dir: &str) -> Option<std::path::PathBuf> {
    let ok = !dir.is_empty() && !dir.starts_with('.') && !dir.contains(['/', '\\', ':']);
    let path = project.join(SCRATCH).join(dir);
    (ok && path.is_dir() && !is_lot(&path)).then_some(path)
}

/// Le dossier a-t-il une `spec.md` ou au moins un fichier de ticket dans `issues/` ?
fn is_lot(root: &Path) -> bool {
    root.join("spec.md").is_file()
        || std::fs::read_dir(root.join("issues")).is_ok_and(|entries| {
            entries.flatten().any(|e| {
                e.file_type().map(|t| t.is_file()).unwrap_or(false) && e.file_name().to_str().and_then(ticket_number).is_some()
            })
        })
}

/// Le projet a-t-il un chantier (un `.scratch/` avec au moins un lot) ? Sans lire les tickets.
pub fn has_board(project: &Path) -> bool {
    !scratch_dirs(project, true).is_empty()
}

/// Chemin absolu d'un fichier du chantier, à partir de son chemin relatif au projet (tel que
/// `Lot::spec` ou `Ticket::path`). None : chemin hors de `.scratch/`, avec `..`, ou absent.
pub fn file_path(project: &Path, rel: &str) -> Option<std::path::PathBuf> {
    let parts: Vec<&str> = rel.split('/').collect();
    let ok = parts.len() >= 2 && parts[0] == SCRATCH && parts.iter().all(|s| !s.is_empty() && *s != "." && *s != ".." && !s.contains(['\\', ':']));
    if !ok {
        return None;
    }
    let path = parts.iter().fold(project.to_path_buf(), |p, s| p.join(s));
    path.is_file().then_some(path)
}

fn read_lot(project: &Path, dir: String) -> Lot {
    let root = project.join(SCRATCH).join(&dir);
    let spec_title = read_text(&root.join("spec.md")).as_deref().and_then(first_title);
    let spec = root.join("spec.md").is_file().then(|| format!("{SCRATCH}/{dir}/spec.md"));
    let kind = if dir.to_lowercase().starts_with("phase-") { LotKind::Phase } else { LotKind::Feature };
    let title = spec_title.unwrap_or_else(|| match kind {
        LotKind::Phase => phase_title(&dir),
        LotKind::Feature => dir.clone(),
    });
    let mut tickets = read_tickets(&root.join("issues"), &format!("{SCRATCH}/{dir}/issues"));
    resolve_blocked(&mut tickets);
    Lot { dir, kind, title, spec, tickets }
}

/// Tickets de `issues/` (pas encore résolus pour « bloqué »).
fn read_tickets(issues: &Path, rel: &str) -> Vec<Ticket> {
    let Ok(entries) = std::fs::read_dir(issues) else { return Vec::new() };
    let mut tickets: Vec<(String, Ticket)> = entries
        .flatten()
        .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
        .filter_map(|e| e.file_name().into_string().ok())
        .filter_map(|name| {
            let number = ticket_number(&name)?;
            let text = read_text(&issues.join(&name)).unwrap_or_default();
            let ticket = parse_ticket(number, &name, format!("{rel}/{name}"), &text);
            Some((name, ticket))
        })
        .collect();
    tickets.sort_by(|a, b| a.1.number.cmp(&b.1.number).then_with(|| a.0.cmp(&b.0)));
    tickets.into_iter().map(|(_, t)| t).collect()
}

/// Numéro d'un fichier de ticket `NN-<slug>.md` ; `None` pour tout autre fichier.
fn ticket_number(file: &str) -> Option<u32> {
    let stem = file.strip_suffix(".md")?;
    let digits: String = stem.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() || !stem[digits.len()..].starts_with('-') {
        return None;
    }
    digits.parse().ok()
}

fn parse_ticket(number: u32, file: &str, path: String, text: &str) -> Ticket {
    let title = first_title(text)
        .map(|t| strip_number(&t, number))
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| slug_title(file));
    let mut status = None;
    let mut blocked_by = Vec::new();
    // Plusieurs champs peuvent partager une ligne, séparés par `·` (`Status: done · Depends on: 02`).
    let fields = text.lines().take_while(|l| !l.starts_with("## ")).flat_map(|l| l.split('·'));
    for field in fields {
        if let Some(v) = header_value(field, "status") {
            status = Some(v.to_string()).filter(|v| !v.is_empty());
        } else if let Some(v) = header_value(field, "blocked by").or_else(|| header_value(field, "depends on")) {
            blocked_by = parse_blocked_by(v);
        }
    }
    let (group, unknown_status) = group_of(status.as_deref());
    Ticket { number, title, path, status, unknown_status, group, blocked_by, blocked: false }
}

/// `Blocked by:` lu en numéros : `all` → [`ALL`], sinon le numéro en tête de chaque élément
/// séparé par une virgule (`08 (done)` → 8, `#3` → 3) ; `none` et le texte libre ne donnent rien.
fn parse_blocked_by(value: &str) -> Vec<u32> {
    if value.trim().eq_ignore_ascii_case("all") {
        return vec![ALL];
    }
    value
        .split(',')
        .filter_map(|part| {
            let part = part.trim().trim_start_matches('#');
            let digits: String = part.chars().take_while(char::is_ascii_digit).collect();
            digits.parse().ok()
        })
        .collect()
}

/// Marqueur provisoire de `Blocked by: all`, remplacé par [`resolve_blocked`].
const ALL: u32 = u32::MAX;

/// Remplace `all` par les autres tickets du lot, ignore les numéros sans ticket, puis calcule
/// « bloqué ».
fn resolve_blocked(tickets: &mut [Ticket]) {
    let numbers: Vec<(u32, bool)> = tickets
        .iter()
        .map(|t| (t.number, matches!(t.group, TicketGroup::Done | TicketGroup::Wontfix)))
        .collect();
    for t in tickets.iter_mut() {
        let mut cited: Vec<u32> = if t.blocked_by.contains(&ALL) {
            numbers.iter().map(|(n, _)| *n).filter(|n| *n != t.number).collect()
        } else {
            t.blocked_by.iter().copied().filter(|n| *n != t.number && numbers.iter().any(|(m, _)| m == n)).collect()
        };
        cited.sort_unstable();
        cited.dedup();
        t.blocked = cited.iter().any(|n| numbers.iter().any(|(m, finished)| m == n && !finished));
        t.blocked_by = cited;
    }
}

/// Groupe d'un statut (casse ignorée) et s'il est inconnu. Pas de ligne `Status:` : à faire,
/// sans être inconnu.
fn group_of(status: Option<&str>) -> (TicketGroup, bool) {
    let Some(s) = status else { return (TicketGroup::Todo, false) };
    match s.to_lowercase().as_str() {
        "needs-triage" | "needs-info" | "ready-for-agent" | "ready-for-human" => (TicketGroup::Todo, false),
        "claimed" => (TicketGroup::InProgress, false),
        "resolved" | "done" => (TicketGroup::Done, false),
        "wontfix" => (TicketGroup::Wontfix, false),
        _ => (TicketGroup::Todo, true),
    }
}

/// Valeur d'une ligne d'en-tête `<clé>: <valeur>` (clé sans tenir compte de la casse).
fn header_value<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let (k, v) = line.split_once(':')?;
    k.trim().eq_ignore_ascii_case(key).then(|| v.trim())
}

fn first_title(text: &str) -> Option<String> {
    text.lines()
        .find_map(|l| l.strip_prefix("# "))
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
}

/// Titre sans le numéro du ticket répété en tête (`04 Advisor`, `04 — Advisor`, `#04: Advisor`).
fn strip_number(title: &str, number: u32) -> String {
    let rest = title.trim_start_matches('#');
    let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
    if digits.is_empty() || digits.parse::<u32>().ok() != Some(number) {
        return title.to_string();
    }
    let rest = &rest[digits.len()..];
    // Un numéro collé à la suite (« 04abc ») n'est pas un préfixe.
    if !rest.is_empty() && !rest.starts_with(|c: char| c.is_whitespace() || ".:-—–)".contains(c)) {
        return title.to_string();
    }
    rest.trim_start_matches(|c: char| c.is_whitespace() || ".:-—–)".contains(c)).to_string()
}

/// Titre tiré d'un nom de fichier `NN-mon-ticket.md` : « Mon ticket ».
fn slug_title(file: &str) -> String {
    let stem = file.strip_suffix(".md").unwrap_or(file);
    let slug = stem.trim_start_matches(|c: char| c.is_ascii_digit()).trim_start_matches('-');
    capitalize(&slug.replace(['-', '_'], " "))
}

/// `phase-3a-local-chat` → « Phase 3a — Local chat ».
fn phase_title(dir: &str) -> String {
    let rest = &dir["phase-".len()..];
    match rest.split_once('-') {
        Some((id, name)) if !name.is_empty() => format!("Phase {id} — {}", capitalize(&name.replace(['-', '_'], " "))),
        _ => format!("Phase {rest}"),
    }
}

fn capitalize(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        Some(c) => c.to_uppercase().chain(chars).collect(),
        None => String::new(),
    }
}

/// Texte d'un fichier, sans BOM, en remplaçant l'UTF-8 invalide.
fn read_text(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    Some(text.strip_prefix('\u{feff}').unwrap_or(&text).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn write(root: &Path, rel: &str, text: &str) {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, text).unwrap();
    }

    fn ticket(status: &str, blocked: &str) -> String {
        format!("# Titre\n\nStatus: {status}\nBlocked by: {blocked}\n\n## Ce qu'on veut\n\nStatus: done\n")
    }

    fn project() -> (tempfile::TempDir, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let p = tmp.path().to_path_buf();
        (tmp, p)
    }

    #[test]
    fn no_scratch_or_empty_scratch_is_no_board() {
        let (_t, p) = project();
        assert!(read(&p).is_empty());
        fs::create_dir_all(p.join(".scratch")).unwrap();
        fs::write(p.join(".scratch/notes.md"), "x").unwrap();
        assert!(read(&p).is_empty());
        assert!(!has_board(&p));
        // Dossier sans spec ni ticket (notes, audit) : pas un lot.
        fs::create_dir_all(p.join(".scratch/lot/issues")).unwrap();
        fs::write(p.join(".scratch/lot/audit.md"), "x").unwrap();
        fs::write(p.join(".scratch/lot/issues/notes.md"), "x").unwrap();
        assert!(!has_board(&p));
        assert!(read(&p).is_empty());
        fs::write(p.join(".scratch/lot/issues/01-a.md"), "# A").unwrap();
        assert!(has_board(&p));
    }

    #[test]
    fn strays_are_folders_without_spec_or_ticket() {
        let (_t, p) = project();
        write(&p, ".scratch/audit/audit-1.md", "x");
        write(&p, ".scratch/audit/sous/notes.md", "x");
        write(&p, ".scratch/mvp/spec.md", "# MVP");
        write(&p, ".scratch/f/issues/01-a.md", "# A");
        write(&p, ".scratch/.cache/x", "x");
        fs::create_dir_all(p.join(".scratch/Vide")).unwrap();
        assert_eq!(
            strays(&p),
            [
                Stray { dir: "audit".into(), files: vec!["audit-1.md".into(), "sous/notes.md".into()] },
                Stray { dir: "Vide".into(), files: vec![] },
            ]
        );
        assert_eq!(stray_path(&p, "audit"), Some(p.join(".scratch").join("audit")));
        assert_eq!(stray_path(&p, "mvp"), None);
        assert_eq!(stray_path(&p, "f"), None);
        assert_eq!(stray_path(&p, ".cache"), None);
        assert_eq!(stray_path(&p, "absent"), None);
        assert_eq!(stray_path(&p, ".."), None);
        assert_eq!(stray_path(&p, "audit/sous"), None);
        assert_eq!(stray_path(&p, r"audit\sous"), None);
    }

    #[test]
    fn file_path_stays_in_scratch() {
        let (_t, p) = project();
        write(&p, ".scratch/lot/issues/01-a.md", "# A
");
        write(&p, "secret.md", "x");
        assert_eq!(file_path(&p, ".scratch/lot/issues/01-a.md"), Some(p.join(".scratch").join("lot").join("issues").join("01-a.md")));
        assert_eq!(file_path(&p, ".scratch/lot/issues/02-b.md"), None);
        assert_eq!(file_path(&p, ".scratch/../secret.md"), None);
        assert_eq!(file_path(&p, "secret.md"), None);
        assert_eq!(file_path(&p, r".scratch/lot\..\..\secret.md"), None);
        assert_eq!(file_path(&p, ".scratch/lot"), None);
    }

    #[test]
    fn lot_titles() {
        let (_t, p) = project();
        write(&p, ".scratch/phase-3a-local-chat/issues/01-a.md", "# A\n");
        write(&p, ".scratch/phase-4-x/spec.md", "intro\n# Phase quatre\n");
        write(&p, ".scratch/review/spec.md", "# Review du code\n\n## Objectif\n");
        fs::create_dir_all(p.join(".scratch/vide")).unwrap();
        let lots = read(&p);
        let by = |d: &str| lots.iter().find(|l| l.dir == d).unwrap();
        // `vide` (ni spec ni ticket) n'est pas un lot.
        assert_eq!(lots.iter().map(|l| l.dir.as_str()).collect::<Vec<_>>(), ["phase-3a-local-chat", "phase-4-x", "review"]);
        assert_eq!(by("phase-3a-local-chat").kind, LotKind::Phase);
        assert_eq!(by("phase-3a-local-chat").title, "Phase 3a — Local chat");
        assert_eq!(by("phase-3a-local-chat").spec, None);
        assert_eq!(by("phase-4-x").title, "Phase quatre");
        assert_eq!(by("review").kind, LotKind::Feature);
        assert_eq!(by("review").title, "Review du code");
        assert_eq!(by("review").spec.as_deref(), Some(".scratch/review/spec.md"));
        // Lot sans issues/ : une spec seule, sans ticket.
        assert!(by("review").tickets.is_empty());
    }

    #[test]
    fn tickets_files_titles_and_order() {
        let (_t, p) = project();
        write(&p, ".scratch/f/issues/10-dix.md", "# 10 — Dix\n");
        write(&p, ".scratch/f/issues/02-deux.md", "# 02 Deux\n");
        write(&p, ".scratch/f/issues/03-trois-sans-titre.md", "Status: done\n");
        write(&p, ".scratch/f/issues/04-quatre.md", "# Ticket 4 : rien à retirer\n");
        write(&p, ".scratch/f/issues/notes.md", "# Pas un ticket\n");
        write(&p, ".scratch/f/issues/05.md", "# Pas un ticket non plus\n");
        let lot = &read(&p)[0];
        let titles: Vec<(u32, &str)> = lot.tickets.iter().map(|t| (t.number, t.title.as_str())).collect();
        assert_eq!(titles, [(2, "Deux"), (3, "Trois sans titre"), (4, "Ticket 4 : rien à retirer"), (10, "Dix")]);
        assert_eq!(lot.tickets[0].path, ".scratch/f/issues/02-deux.md");
    }

    #[test]
    fn statuses() {
        let cases = [
            (None, TicketGroup::Todo, false),
            (Some("ready-for-agent"), TicketGroup::Todo, false),
            (Some("Needs-Triage"), TicketGroup::Todo, false),
            (Some("needs-info"), TicketGroup::Todo, false),
            (Some("ready-for-human"), TicketGroup::Todo, false),
            (Some("CLAIMED"), TicketGroup::InProgress, false),
            (Some("resolved"), TicketGroup::Done, false),
            (Some("Done"), TicketGroup::Done, false),
            (Some("wontfix"), TicketGroup::Wontfix, false),
            (Some("en pause"), TicketGroup::Todo, true),
        ];
        for (status, group, unknown) in cases {
            let text = match status {
                Some(s) => format!("# T\n\nStatus: {s}\n"),
                None => "# T\n".to_string(),
            };
            let t = parse_ticket(1, "01-t.md", String::new(), &text);
            assert_eq!((t.status.as_deref(), t.group, t.unknown_status), (status, group, unknown), "{status:?}");
        }
        // Seul l'en-tête compte : un `Status:` après le premier `## ` est ignoré.
        let t = parse_ticket(1, "01-t.md", String::new(), "# T\n\n## Notes\n\nStatus: done\n");
        assert_eq!((t.status, t.group), (None, TicketGroup::Todo));
    }

    #[test]
    fn header_fields_on_one_line() {
        let text = "# T\nStatus: done · Depends on: 02, 03 (start) · Spec: ../spec.md\n";
        let t = parse_ticket(1, "01-t.md", String::new(), text);
        assert_eq!((t.status.as_deref(), t.group, t.unknown_status), (Some("done"), TicketGroup::Done, false));
        assert_eq!(t.blocked_by, [2, 3]);
    }

    #[test]
    fn blocked_by_values() {
        assert_eq!(parse_blocked_by("none"), Vec::<u32>::new());
        assert_eq!(parse_blocked_by("08 (done)"), [8]);
        assert_eq!(parse_blocked_by("02, 03"), [2, 3]);
        assert_eq!(parse_blocked_by("#4, le ticket d'auth"), [4]);
        assert_eq!(parse_blocked_by("All"), [ALL]);
        assert_eq!(parse_blocked_by("le ticket d'auth"), Vec::<u32>::new());
    }

    #[test]
    fn blocked_computation() {
        let (_t, p) = project();
        write(&p, ".scratch/f/issues/01-a.md", &ticket("done", "none"));
        write(&p, ".scratch/f/issues/02-b.md", &ticket("claimed", "01"));
        write(&p, ".scratch/f/issues/03-c.md", &ticket("ready-for-agent", "01, 02"));
        write(&p, ".scratch/f/issues/04-d.md", &ticket("wontfix", "none"));
        write(&p, ".scratch/f/issues/05-e.md", &ticket("ready-for-agent", "04, 99"));
        write(&p, ".scratch/f/issues/06-f.md", &ticket("ready-for-agent", "all"));
        write(&p, ".scratch/f/issues/07-g.md", &ticket("ready-for-agent", "08 (done)"));
        let lot = &read(&p)[0];
        let t = |n: u32| lot.tickets.iter().find(|t| t.number == n).unwrap();
        assert!(!t(1).blocked);
        assert!(!t(2).blocked, "01 est fait");
        assert!(t(3).blocked, "02 est en cours");
        assert_eq!(t(3).blocked_by, [1, 2]);
        assert!(!t(5).blocked, "04 wontfix, 99 inexistant");
        assert_eq!(t(5).blocked_by, [4]);
        assert!(t(6).blocked);
        assert_eq!(t(6).blocked_by, [1, 2, 3, 4, 5, 7]);
        assert!(!t(7).blocked, "08 n'existe pas");
        assert!(t(7).blocked_by.is_empty());
    }

    #[test]
    fn defaults_and_old_config() {
        let s: ChantierSettings = serde_json::from_str("{}").unwrap();
        assert!(!s.enabled);
        let m: crate::config::Modules = serde_json::from_str("{}").unwrap();
        assert_eq!(m.chantier, ChantierSettings::default());
        let p: crate::config::ProjectPrefs = serde_json::from_str("{}").unwrap();
        assert!(p.chantier.is_empty());
        assert!(!serde_json::to_string(&p).unwrap().contains("chantier"), "rien d'écrit tant que vide");
        let s: ChantierSettings = serde_json::from_str(r#"{"enabled":true,"template":"T {ticket}"}"#).unwrap();
        assert_eq!(s.template.as_deref(), Some("T {ticket}"));
    }

    #[test]
    fn board_prefs_and_ticket_prompts_round_trip() {
        let json = r#"{"chantier":{"sections":{"chantier":"s1"}},"pendingPrompts":[{"id":"p","text":"x","name":"04 Lancer","chantier":{"lot":"chantier","lotTitle":"Chantier","ticket":".scratch/chantier/issues/04-a.md"}}]}"#;
        let p: crate::config::ProjectPrefs = serde_json::from_str(json).unwrap();
        assert_eq!(p.chantier.sections.get("chantier").map(String::as_str), Some("s1"));
        let prompt = &p.pending_prompts[0];
        assert_eq!(prompt.name.as_deref(), Some("04 Lancer"));
        assert_eq!(prompt.chantier.as_ref().map(|t| t.lot_title.as_str()), Some("Chantier"));
        let back = serde_json::to_string(&p).unwrap();
        assert!(back.contains(r#""lotTitle":"Chantier""#) && back.contains(r#""sections":{"chantier":"s1"}"#));
        let plain: crate::config::PendingPrompt = serde_json::from_str(r#"{"id":"p","text":"x"}"#).unwrap();
        assert_eq!(serde_json::to_string(&plain).unwrap(), r#"{"id":"p","text":"x"}"#);
    }

    const T4: &str = ".scratch/chantier/issues/04-lancer.md";
    const T5: &str = ".scratch/chantier/issues/05-lien.md";

    /// Configuration telle que l'interface l'écrit après des lancements : le ticket 04 lancé
    /// deux fois (historique), le 05 une fois.
    fn linked_config() -> crate::config::Config {
        let json = format!(r#"{{"projects":{{"C--p":{{"chantier":{{"conversations":{{"{T4}":["a","b"],"{T5}":["c"]}}}}}}}}}}"#);
        serde_json::from_str(&json).unwrap()
    }

    fn links<'a>(cfg: &'a crate::config::Config, ticket: &str) -> Vec<&'a str> {
        cfg.projects["C--p"].chantier.conversations.get(ticket).map_or(Vec::new(), |v| v.iter().map(String::as_str).collect())
    }

    #[test]
    fn launches_are_kept_in_order_and_round_trip() {
        let cfg = linked_config();
        // Relance : la dernière conversation est en fin de liste, les précédentes restent.
        assert_eq!(links(&cfg, T4), ["a", "b"]);
        assert_eq!(links(&cfg, T5), ["c"]);
        assert!(!cfg.projects["C--p"].chantier.is_empty());
        let back: crate::config::Config = serde_json::from_str(&serde_json::to_string(&cfg).unwrap()).unwrap();
        assert_eq!(back.projects["C--p"].chantier, cfg.projects["C--p"].chantier);
    }

    #[test]
    fn handoff_successor_replaces_parent_in_the_link() {
        let mut cfg = linked_config();
        crate::handoff::apply(&mut cfg, "b", "b2", 1);
        assert_eq!(links(&cfg, T4), ["a", "b2"], "la suite prend la place de la parente");
        assert_eq!(links(&cfg, T5), ["c"]);
        // Hand off d'une conversation plus ancienne : elle garde son rang dans l'historique.
        crate::handoff::apply(&mut cfg, "a", "a2", 2);
        assert_eq!(links(&cfg, T4), ["a2", "b2"]);
        // Appliqué deux fois, ou suite déjà dans le lien : pas de doublon.
        crate::handoff::apply(&mut cfg, "a", "a2", 3);
        replace_conversation(&mut cfg, "a2", "b2");
        assert_eq!(links(&cfg, T4), ["b2"]);
        // Conversation sans ticket : rien ne change.
        crate::handoff::apply(&mut cfg, "x", "y", 4);
        assert_eq!(links(&cfg, T5), ["c"]);
    }

    #[test]
    fn deleted_or_trashed_conversations_leave_the_link() {
        use std::collections::HashSet;
        let mut cfg = linked_config();
        // « a » archivée (pas supprimée) : gardée ; « c » supprimée : son ticket quitte la liste.
        cfg.archives.push(crate::config::ArchiveEntry { session_id: "a".into(), project_key: "C--p".into(), ..Default::default() });
        let existing: HashSet<String> = ["b"].map(String::from).into();
        assert!(crate::config::prune_conversations(&mut cfg, &existing));
        assert_eq!(links(&cfg, T4), ["a", "b"]);
        assert!(!cfg.projects["C--p"].chantier.conversations.contains_key(T5));
        assert!(!crate::config::prune_conversations(&mut cfg, &existing), "rien de plus à retirer");
        // « a » mise à la Corbeille depuis les archives.
        cfg.archives.clear();
        assert!(crate::config::prune_conversations(&mut cfg, &existing));
        assert_eq!(links(&cfg, T4), ["b"]);
        // Plus aucune : plus rien d'écrit.
        assert!(crate::config::prune_conversations(&mut cfg, &HashSet::new()));
        assert!(cfg.projects["C--p"].chantier.is_empty());
    }
}

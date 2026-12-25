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
//! Liste tolérante : un fichier en erreur est listé avec son erreur, les autres sont lus
//! normalement. L'écriture (éditeur des reviewers, ADR 0010) ne touche qu'aux fichiers `*.md`
//! d'un dossier d'agents et ne réécrit que les champs modifiés (voir [`AgentDoc`]).

use crate::commands_list;
use crate::ui_error::ui_err;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

/// Emplacement d'un agent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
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
    /// `effort:` de l'en-tête, prioritaire sur celui des réglages Review (inutile à l'interface).
    #[serde(skip)]
    pub effort: Option<String>,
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
        effort: None,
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
    // Même lecture que l'éditeur : la liste et l'éditeur voient les mêmes champs.
    match AgentDoc::parse(&text, &agent.name) {
        Ok(doc) => {
            let f = doc.fields();
            agent.name = f.name;
            agent.description = commands_list::one_line(&f.description);
            agent.model = f.model;
            agent.effort = doc.effort();
        }
        Err(e) => agent.error = Some(e),
    }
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

// ---------------------------------------------------------------------------
// Édition (ADR 0010) : l'app écrit un fichier d'agent sur Enregistrer ou Supprimer, sans rien
// perdre de ce que l'éditeur ne connaît pas.
// ---------------------------------------------------------------------------

/// Champs modifiables d'un agent dans l'éditeur des reviewers.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentFields {
    pub name: String,
    pub description: String,
    /// `None` (ou vide) : pas de ligne `model:`, modèle des réglages Review.
    pub model: Option<String>,
    /// Corps du fichier, fins de ligne `\n`, sans les lignes vides qui l'entourent.
    pub prompt: String,
}

/// Fichier d'agent lu tel quel : chaque ligne de l'en-tête est gardée avec sa fin de ligne, pour
/// ne réécrire que les clés modifiées (autres clés, ordre, commentaires conservés).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AgentDoc {
    /// Fin de ligne du fichier (celle de sa première ligne).
    eol: &'static str,
    /// Le fichier avait un en-tête `---` … `---`.
    has_header: bool,
    /// Ligne `---` d'ouverture et de fermeture, telles quelles (fins de ligne comprises).
    open: String,
    close: String,
    /// Lignes de l'en-tête, fins de ligne comprises.
    header: Vec<String>,
    /// Tout ce qui suit la ligne de fermeture.
    body: String,
    /// Nom du fichier sans `.md` : nom de l'agent sans `name:`.
    stem: String,
}

/// Une clé de premier niveau de l'en-tête : lignes `start..end` (suite de la valeur comprise).
#[derive(Debug, Clone, PartialEq, Eq)]
struct Entry {
    key: String,
    start: usize,
    end: usize,
    value: String,
}

fn strip_eol(line: &str) -> &str {
    line.trim_end_matches(['\r', '\n'])
}

fn indented(line: &str) -> bool {
    line.starts_with(' ') || line.starts_with('\t')
}

/// Clés de premier niveau de l'en-tête, avec leur valeur lue comme Claude Code la lirait pour
/// les cas courants (valeur simple, entre guillemets, bloc `>` ou `|`).
fn entries(header: &[String]) -> Vec<Entry> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < header.len() {
        let line = strip_eol(&header[i]);
        let key_line = !indented(line) && !line.starts_with('#') && !line.starts_with('-') && line.contains(':');
        if !key_line {
            i += 1;
            continue;
        }
        let (key, raw) = line.split_once(':').unwrap();
        // Suite de la valeur : lignes indentées, et lignes vides suivies d'une ligne indentée.
        let mut end = i + 1;
        while end < header.len() {
            let l = strip_eol(&header[end]);
            if l.trim().is_empty() {
                let next = header[end..].iter().map(|l| strip_eol(l)).find(|l| !l.trim().is_empty());
                if next.is_some_and(indented) {
                    end += 1;
                    continue;
                }
                break;
            }
            if !indented(l) {
                break;
            }
            end += 1;
        }
        let cont: Vec<&str> = header[i + 1..end].iter().map(|l| strip_eol(l).trim()).collect();
        out.push(Entry { key: key.trim().to_string(), start: i, end, value: scalar_value(raw.trim(), &cont) });
        i = end;
    }
    out
}

/// Valeur d'une clé : `raw` (après `:`) et les lignes qui la continuent, déjà sans indentation.
fn scalar_value(raw: &str, cont: &[&str]) -> String {
    let block = raw.split(" #").next().unwrap_or("").trim();
    if block.starts_with('|') || block.starts_with('>') {
        let literal = block.starts_with('|');
        let text = if literal { cont.join("\n") } else { cont.iter().filter(|l| !l.is_empty()).copied().collect::<Vec<_>>().join(" ") };
        return text.trim_end_matches('\n').to_string();
    }
    let mut parts = vec![raw];
    parts.extend(cont.iter().filter(|l| !l.is_empty()));
    let joined = parts.join(" ");
    let joined = joined.trim();
    if let Some(inner) = joined.strip_prefix('"').and_then(|s| s.strip_suffix('"')) {
        return unescape_double(inner);
    }
    if let Some(inner) = joined.strip_prefix('\'').and_then(|s| s.strip_suffix('\'')) {
        return inner.replace("''", "'");
    }
    joined.split(" #").next().unwrap_or("").trim().to_string()
}

fn unescape_double(s: &str) -> String {
    let mut out = String::new();
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('n') => out.push('\n'),
            Some('t') => out.push('\t'),
            Some('r') => out.push('\r'),
            Some('"') => out.push('"'),
            Some('\\') => out.push('\\'),
            Some(o) => {
                out.push('\\');
                out.push(o);
            }
            None => out.push('\\'),
        }
    }
    out
}

/// Valeur YAML sur une ligne : telle quelle si elle ne risque pas d'être mal lue, sinon entre
/// guillemets doubles.
fn yaml_scalar(v: &str) -> String {
    let reserved = ["true", "false", "yes", "no", "on", "off", "null", "~"];
    let needs_quotes = v.is_empty()
        || v.trim() != v
        || v.starts_with(|c: char| "-?:,[]{}#&*!|>'\"%@`".contains(c))
        || v.contains(": ")
        || v.contains(" #")
        || v.ends_with(':')
        || v.chars().any(char::is_control)
        || reserved.iter().any(|r| v.eq_ignore_ascii_case(r))
        || v.parse::<f64>().is_ok();
    if !needs_quotes {
        return v.to_string();
    }
    let mut out = String::from("\"");
    for c in v.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            '\r' => out.push_str("\\r"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Modèle choisi : `None` si absent ou vide.
fn model_of(m: &Option<String>) -> Option<&str> {
    m.as_deref().map(str::trim).filter(|m| !m.is_empty())
}

/// Corps : (lignes vides de tête, prompt brut, fin de ligne et lignes vides de queue).
fn split_body(body: &str) -> (&str, &str, &str) {
    let rest = body.trim_start_matches(['\r', '\n']);
    let lead = &body[..body.len() - rest.len()];
    let middle = rest.trim_end_matches(['\r', '\n']);
    (lead, middle, &rest[middle.len()..])
}

impl AgentDoc {
    /// Lit le texte d'un fichier d'agent. Sans en-tête, tout le texte est le prompt ; un en-tête
    /// jamais fermé est une erreur (on ne saurait pas où s'arrête l'en-tête).
    pub fn parse(text: &str, stem: &str) -> Result<Self, AgentError> {
        let text = text.strip_prefix('\u{feff}').unwrap_or(text);
        let lines: Vec<&str> = text.split_inclusive('\n').collect();
        let eol = if lines.first().is_some_and(|l| l.ends_with("\r\n")) { "\r\n" } else { "\n" };
        let mut doc = Self { eol, has_header: false, open: String::new(), close: String::new(), header: Vec::new(), body: String::new(), stem: stem.to_string() };
        match header_error(text) {
            Some(AgentError::MissingHeader) => {
                doc.body = text.to_string();
                return Ok(doc);
            }
            Some(e) => return Err(e),
            None => {}
        }
        let close = (1..lines.len()).find(|&i| lines[i].trim_end() == "---").ok_or(AgentError::InvalidHeader)?;
        doc.has_header = true;
        doc.open = lines[0].to_string();
        doc.header = lines[1..close].iter().map(|l| l.to_string()).collect();
        doc.close = lines[close].to_string();
        doc.body = lines[close + 1..].concat();
        Ok(doc)
    }

    fn entry(&self, key: &str) -> Option<Entry> {
        entries(&self.header).into_iter().find(|e| e.key == key)
    }

    /// `effort:` de l'en-tête, que l'éditeur ne montre pas.
    pub fn effort(&self) -> Option<String> {
        self.entry("effort").map(|e| e.value).filter(|v| !v.is_empty())
    }

    /// Champs tels que l'éditeur les montre.
    pub fn fields(&self) -> AgentFields {
        let value = |k: &str| self.entry(k).map(|e| e.value).filter(|v| !v.is_empty());
        AgentFields {
            name: value("name").unwrap_or_else(|| self.stem.clone()),
            description: value("description").unwrap_or_default(),
            model: value("model"),
            prompt: split_body(&self.body).1.replace("\r\n", "\n"),
        }
    }

    /// Remplace (ou ajoute, ou retire si `value` est `None`) la clé `key`. Clé absente : ajoutée
    /// après la première clé présente de `after`, sinon en tête (`at_end` : en fin d'en-tête).
    fn set_key(&mut self, key: &str, value: Option<&str>, after: &[&str], at_end: bool) {
        let all = entries(&self.header);
        let line = value.map(|v| format!("{key}: {}{}", yaml_scalar(v), self.eol));
        match (all.iter().find(|e| e.key == key), line) {
            (Some(e), Some(line)) => {
                self.header.splice(e.start..e.end, [line]);
            }
            (Some(e), None) => {
                self.header.drain(e.start..e.end);
            }
            (None, Some(line)) => {
                let pos = after
                    .iter()
                    .find_map(|k| all.iter().find(|e| e.key == *k).map(|e| e.end))
                    .unwrap_or(if at_end { self.header.len() } else { 0 });
                self.header.insert(pos, line);
            }
            (None, None) => {}
        }
    }

    /// Texte du fichier avec `fields` : seuls les champs qui diffèrent de ceux du fichier sont
    /// réécrits. Sans modification, le texte est identique à l'original (BOM retiré).
    pub fn render(&self, fields: &AgentFields) -> String {
        let orig = self.fields();
        let prompt = fields.prompt.replace("\r\n", "\n");
        let unchanged = fields.name == orig.name && fields.description == orig.description && model_of(&fields.model) == model_of(&orig.model) && prompt == orig.prompt;
        if unchanged {
            return format!("{}{}{}{}", self.open, self.header.concat(), self.close, self.body);
        }
        let mut doc = self.clone();
        let fresh = !doc.has_header;
        if fresh {
            doc.open = format!("---{}", doc.eol);
            doc.close = format!("---{}", doc.eol);
        }
        if fresh || fields.name != orig.name {
            doc.set_key("name", Some(&fields.name), &[], false);
        }
        if fresh || fields.description != orig.description {
            doc.set_key("description", Some(&fields.description), &["name"], false);
        }
        let model = model_of(&fields.model);
        if model != model_of(&orig.model) {
            doc.set_key("model", model, &["tools", "description", "name"], true);
        }
        if prompt != orig.prompt {
            let (lead, middle, trail) = split_body(&self.body);
            let (lead, trail) = if middle.is_empty() || (lead.is_empty() && fresh) { (doc.eol, doc.eol) } else { (lead, trail) };
            let trimmed = prompt.trim_matches('\n');
            doc.body = if trimmed.is_empty() { String::new() } else { format!("{lead}{}{trail}", trimmed.replace('\n', doc.eol)) };
            if !doc.body.is_empty() && !doc.close.ends_with('\n') {
                doc.close.push_str(doc.eol);
            }
        }
        format!("{}{}{}{}", doc.open, doc.header.concat(), doc.close, doc.body)
    }

    /// Nouveau fichier d'agent (fins de ligne LF) : outils de la review, modèle s'il est choisi.
    pub fn new_file(fields: &AgentFields) -> String {
        let mut s = format!("---\nname: {}\ndescription: {}\ntools: Read, Grep, Glob\n", yaml_scalar(&fields.name), yaml_scalar(&fields.description));
        if let Some(m) = model_of(&fields.model) {
            s.push_str(&format!("model: {}\n", yaml_scalar(m)));
        }
        s.push_str("---\n");
        let prompt = fields.prompt.replace("\r\n", "\n");
        let prompt = prompt.trim_matches('\n');
        if !prompt.is_empty() {
            s.push_str(&format!("\n{prompt}\n"));
        }
        s
    }
}

/// Empreinte du contenu d'un fichier (FNV-1a 64 bits et taille) : l'enregistrement est refusé
/// si le fichier ne l'a plus.
pub fn fingerprint(bytes: &[u8]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}-{}", bytes.len())
}

/// Nom d'agent valide : minuscules ASCII, chiffres et tirets, ni vide ni commençant par un tiret
/// (`--agent -x` serait lu comme une option).
pub fn valid_name(name: &str) -> bool {
    !name.is_empty() && !name.starts_with('-') && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// Nom et description (la seule vérification qui ne dépend pas du disque).
pub fn validate(fields: &AgentFields) -> Result<(), String> {
    if !valid_name(&fields.name) {
        return Err(ui_err("review.agentNameInvalid", json!({ "name": fields.name })));
    }
    if fields.description.trim().is_empty() {
        return Err(ui_err("review.agentDescriptionEmpty", json!({})));
    }
    Ok(())
}

/// Chemin absolu sans liens ni `\\?\` divergents : la partie existante est canonisée, le reste
/// ajouté tel quel.
fn canon(p: &Path) -> PathBuf {
    if let Ok(c) = p.canonicalize() {
        return c;
    }
    match (p.parent(), p.file_name()) {
        (Some(parent), Some(name)) if !parent.as_os_str().is_empty() => canon(parent).join(name),
        _ => p.to_path_buf(),
    }
}

fn same_path(a: &Path, b: &Path) -> bool {
    canon(a) == canon(b)
}

/// Emplacement d'un fichier d'agent qu'on peut écrire : `<nom>.md` directement dans le dossier
/// des agents personnels, ou dans un dossier `.claude/agents` (projet). Autre chemin : `None`.
pub fn writable_location(path: &Path, claude_dir: &Path) -> Option<Location> {
    use std::path::Component;
    if !path.is_absolute() || path.components().any(|c| matches!(c, Component::ParentDir | Component::CurDir)) {
        return None;
    }
    if !path.extension().is_some_and(|x| x.eq_ignore_ascii_case("md")) {
        return None;
    }
    let parent = path.parent()?;
    if same_path(parent, &claude_dir.join("agents")) {
        return Some(Location::Personal);
    }
    let in_claude_agents = parent.file_name().is_some_and(|n| n == "agents") && parent.parent().and_then(Path::file_name).is_some_and(|n| n == ".claude");
    in_claude_agents.then_some(Location::Project)
}

fn outside(path: &Path) -> String {
    ui_err("review.agentOutside", json!({ "path": path.to_string_lossy() }))
}

fn stem_of(path: &Path) -> String {
    path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default()
}

/// Lit le fichier `path` s'il a toujours l'empreinte `expected` (non vérifiée si `None`).
fn read_checked(path: &Path, expected: Option<&str>) -> Result<Vec<u8>, String> {
    let bytes = match std::fs::read(path) {
        Ok(b) => b,
        Err(_) if expected.is_some() => return Err(ui_err("review.agentChanged", json!({ "path": path.to_string_lossy() }))),
        Err(e) => return Err(ui_err("review.agentReadFailed", json!({ "path": path.to_string_lossy(), "detail": e.to_string() }))),
    };
    if expected.is_some_and(|fp| fp != fingerprint(&bytes)) {
        return Err(ui_err("review.agentChanged", json!({ "path": path.to_string_lossy() })));
    }
    Ok(bytes)
}

/// Fichier d'agent ouvert dans l'éditeur.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedAgent {
    pub path: String,
    pub fields: AgentFields,
    /// À renvoyer à l'enregistrement ou à la suppression (conflit si le fichier a changé).
    pub fingerprint: String,
}

pub fn open(path: &Path) -> Result<OpenedAgent, String> {
    let bytes = read_checked(path, None)?;
    let text = String::from_utf8(bytes.clone()).map_err(|e| ui_err("review.agentReadFailed", json!({ "path": path.to_string_lossy(), "detail": e.to_string() })))?;
    let doc = AgentDoc::parse(&text, &stem_of(path)).map_err(|_| ui_err("review.agentInvalidHeader", json!({ "path": path.to_string_lossy() })))?;
    Ok(OpenedAgent { path: path.to_string_lossy().into_owned(), fields: doc.fields(), fingerprint: fingerprint(&bytes) })
}

/// Ce qu'un enregistrement va faire, décidé sans rien écrire.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SavePlan {
    pub target: PathBuf,
    /// Fichier modifié ; renommé s'il diffère de `target`.
    pub original: Option<PathBuf>,
    pub content: String,
}

impl SavePlan {
    pub fn renamed(&self) -> bool {
        self.original.as_deref().is_some_and(|o| !same_path(o, &self.target))
    }
}

/// Vérifie une demande d'enregistrement et calcule le fichier à écrire.
/// - `original` : fichier modifié (`None` : création dans `location`, sous `cwd` pour le projet) ;
/// - `expected` : empreinte lue à l'ouverture, refus si le fichier a changé depuis ;
/// - renommer = écrire `<nouveau nom>.md` dans le même dossier.
pub fn plan_save(claude_dir: &Path, location: Location, cwd: Option<&Path>, original: Option<&Path>, fields: &AgentFields, expected: Option<&str>) -> Result<SavePlan, String> {
    validate(fields)?;
    let (dir, doc) = match original {
        Some(orig) => {
            if writable_location(orig, claude_dir) != Some(location) {
                return Err(outside(orig));
            }
            let bytes = read_checked(orig, expected)?;
            let text = String::from_utf8(bytes).map_err(|e| ui_err("review.agentReadFailed", json!({ "path": orig.to_string_lossy(), "detail": e.to_string() })))?;
            let doc = AgentDoc::parse(&text, &stem_of(orig)).map_err(|_| ui_err("review.agentInvalidHeader", json!({ "path": orig.to_string_lossy() })))?;
            (orig.parent().map(Path::to_path_buf).unwrap_or_default(), Some(doc))
        }
        None => match location {
            Location::Personal => (claude_dir.join("agents"), None),
            Location::Project => {
                let cwd = cwd.filter(|c| c.is_absolute() && c.is_dir()).ok_or_else(|| ui_err("review.agentNoProject", json!({})))?;
                (cwd.join(".claude").join("agents"), None)
            }
        },
    };
    let same_name = doc.as_ref().is_some_and(|d| d.fields().name == fields.name);
    let target = match original {
        Some(orig) if same_name => orig.to_path_buf(),
        _ => dir.join(format!("{}.md", fields.name)),
    };
    if writable_location(&target, claude_dir) != Some(location) {
        return Err(outside(&target));
    }
    let is_original = |p: &Path| original.is_some_and(|o| same_path(o, p));
    let taken = scan_dir(&dir, location).iter().any(|a| a.name == fields.name && !is_original(Path::new(&a.path)));
    if taken || (target.exists() && !is_original(&target)) {
        return Err(ui_err("review.agentNameTaken", json!({ "name": fields.name })));
    }
    let content = match &doc {
        Some(d) => d.render(fields),
        None => AgentDoc::new_file(fields),
    };
    Ok(SavePlan { target, original: original.map(Path::to_path_buf), content })
}

/// Une commande p4 passée par l'app sur un fichier d'agent, à montrer après l'enregistrement.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VcsAction {
    /// `edit`, `add`, `move`, `delete` ou `revert`.
    pub verb: String,
    pub path: String,
}

/// Gestion de versions d'un enregistrement ou d'une suppression : rien hors p4.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VcsReport {
    pub actions: Vec<VcsAction>,
    /// Erreur p4 après coup (fichier écrit mais pas ajouté) : texte brut du serveur.
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    pub path: String,
    pub fingerprint: String,
    pub vcs: VcsReport,
}

/// Perforce vu par l'enregistrement (remplaçable dans les tests).
pub trait P4 {
    fn state(&self, path: &Path) -> Result<crate::vcs::p4::FileState, String>;
    /// `edit`, `add` ou `delete` dans la changelist par défaut.
    fn open(&self, verb: &str, path: &Path) -> Result<(), String>;
    fn move_to(&self, from: &Path, to: &Path) -> Result<(), String>;
    fn revert(&self, path: &Path) -> Result<(), String>;
}

/// [`P4`] sur un workspace : changelist par défaut, jamais celle d'une conversation.
pub struct RepoP4<'a>(pub &'a crate::vcs::Repo);

impl P4 for RepoP4<'_> {
    fn state(&self, path: &Path) -> Result<crate::vcs::p4::FileState, String> {
        crate::vcs::p4::file_state(self.0, &path.to_string_lossy())
    }
    fn open(&self, verb: &str, path: &Path) -> Result<(), String> {
        crate::vcs::p4::open_file(self.0, verb, "default", &path.to_string_lossy())
    }
    fn move_to(&self, from: &Path, to: &Path) -> Result<(), String> {
        crate::vcs::p4::move_file(self.0, "default", &from.to_string_lossy(), &to.to_string_lossy())
    }
    fn revert(&self, path: &Path) -> Result<(), String> {
        crate::vcs::p4::revert_file(self.0, &path.to_string_lossy())
    }
}

fn p4_failed(detail: String) -> String {
    ui_err("review.agentP4Failed", json!({ "detail": detail }))
}

fn write_file(path: &Path, content: &str) -> Result<(), String> {
    let fail = |e: std::io::Error| ui_err("review.agentWriteFailed", json!({ "path": path.to_string_lossy(), "detail": e.to_string() }));
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(fail)?;
    }
    // `String` : UTF-8, sans BOM.
    std::fs::write(path, content.as_bytes()).map_err(fail)
}

fn remove_file(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(ui_err("review.agentWriteFailed", json!({ "path": path.to_string_lossy(), "detail": e.to_string() }))),
        _ => Ok(()),
    }
}

/// Écrit un [`SavePlan`]. En p4 (`p4` donné) : `p4 edit` avant de modifier un fichier suivi,
/// `p4 move` pour renommer un fichier suivi ou ouvert, `p4 add` après une création ; sans p4 :
/// écriture seule. Un fichier déjà ouvert reste dans sa changelist.
pub fn apply_save(plan: &SavePlan, p4: Option<&dyn P4>) -> Result<Saved, String> {
    let mut vcs = VcsReport::default();
    let action = |verb: &str, p: &Path| VcsAction { verb: verb.to_string(), path: p.to_string_lossy().into_owned() };
    let mut add_new = false;
    match (&plan.original, p4) {
        (Some(orig), Some(p4)) => {
            let st = p4.state(orig).map_err(p4_failed)?;
            let in_p4 = st.tracked || st.opened.is_some();
            if st.tracked && st.opened.is_none() {
                p4.open("edit", orig).map_err(p4_failed)?;
                vcs.actions.push(action("edit", orig));
            }
            if plan.renamed() {
                if in_p4 {
                    p4.move_to(orig, &plan.target).map_err(p4_failed)?;
                    vcs.actions.push(action("move", &plan.target));
                } else {
                    add_new = true;
                }
            }
        }
        (None, Some(_)) => add_new = true,
        _ => {}
    }
    write_file(&plan.target, &plan.content)?;
    if let Some(orig) = &plan.original {
        // Renommage hors p4 (ou fichier inconnu de p4) : l'ancien fichier part après l'écriture du nouveau.
        if plan.renamed() && orig.exists() {
            remove_file(orig)?;
        }
    }
    if let (true, Some(p4)) = (add_new, p4) {
        match p4.open("add", &plan.target) {
            Ok(()) => vcs.actions.push(action("add", &plan.target)),
            Err(e) => vcs.error = Some(e),
        }
    }
    let bytes = std::fs::read(&plan.target).unwrap_or_else(|_| plan.content.clone().into_bytes());
    Ok(Saved { path: plan.target.to_string_lossy().into_owned(), fingerprint: fingerprint(&bytes), vcs })
}

/// Supprime un fichier d'agent s'il a toujours l'empreinte `expected`. En p4 : `p4 delete` d'un
/// fichier suivi (après `p4 revert` s'il était ouvert), `p4 revert` puis suppression d'un
/// fichier seulement ouvert en ajout.
pub fn delete(path: &Path, claude_dir: &Path, expected: &str, p4: Option<&dyn P4>) -> Result<VcsReport, String> {
    if writable_location(path, claude_dir).is_none() {
        return Err(outside(path));
    }
    read_checked(path, Some(expected))?;
    let mut vcs = VcsReport::default();
    let action = |verb: &str| VcsAction { verb: verb.to_string(), path: path.to_string_lossy().into_owned() };
    if let Some(p4) = p4 {
        let st = p4.state(path).map_err(p4_failed)?;
        if st.opened.is_some() {
            p4.revert(path).map_err(p4_failed)?;
            vcs.actions.push(action("revert"));
        }
        if st.tracked {
            p4.open("delete", path).map_err(p4_failed)?;
            vcs.actions.push(action("delete"));
        }
    }
    remove_file(path)?;
    Ok(vcs)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }

    fn find<'a>(list: &'a [ReviewerAgent], name: &str, loc: Location) -> &'a ReviewerAgent {
        list.iter().find(|a| a.name == name && a.location == loc).unwrap_or_else(|| panic!("{name} absent de {list:?}"))
    }

    #[test]
    fn full_header() {
        let tmp = tempfile::tempdir().unwrap();
        let f = tmp.path().join("securite.md");
        write(&f, "---\nname: securite\ndescription: >\n  Relit les failles\ntools: Read, Grep, Glob\nmodel: opus\neffort: high\ncolor: red\n---\n\nTu es un expert sécurité.\n");
        let a = read_agent(&f, Location::Project);
        assert_eq!(a.name, "securite");
        assert_eq!(a.description, "Relit les failles");
        assert_eq!(a.model.as_deref(), Some("opus"));
        assert_eq!(a.effort.as_deref(), Some("high"));
        assert_eq!(a.location, Location::Project);
        assert_eq!(a.path, f.to_string_lossy());
        assert!(a.error.is_none() && !a.masked && a.usable());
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
        assert_eq!(a.effort, None);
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
        assert!(!a.usable());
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
        assert!(find(&list, "bon", Location::Personal).usable());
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
        assert!(find(&list, "securite", Location::Personal).usable());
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

    // --- Édition ---

    const RICH: &str = "---\r\n# Reviewer maison\r\nname: securite\r\ndescription: >\r\n  Relit les failles\r\n  et les secrets\r\ntools: Read, Grep, Glob\r\ncolor: red   # rouge vif\r\nskills:\r\n  - audit\r\n---\r\n\r\nTu es un expert sécurité.\r\n\r\nSois bref.\r\n";

    fn fields(name: &str, desc: &str, model: Option<&str>, prompt: &str) -> AgentFields {
        AgentFields { name: name.into(), description: desc.into(), model: model.map(str::to_string), prompt: prompt.into() }
    }

    fn edit(text: &str, f: impl FnOnce(&mut AgentFields)) -> String {
        let doc = AgentDoc::parse(text, "fichier").unwrap();
        let mut fl = doc.fields();
        f(&mut fl);
        doc.render(&fl)
    }

    fn err_code(e: &str) -> String {
        serde_json::from_str::<serde_json::Value>(e).unwrap()["uiError"].as_str().unwrap().to_string()
    }

    #[test]
    fn read_fields() {
        let doc = AgentDoc::parse(RICH, "fichier").unwrap();
        assert_eq!(doc.fields(), fields("securite", "Relit les failles et les secrets", None, "Tu es un expert sécurité.\n\nSois bref."));
        let doc = AgentDoc::parse("---\ndescription: \"a: b \\\"c\\\"\"\nmodel: 'son''net'\n---\nCorps", "perfs").unwrap();
        assert_eq!(doc.fields(), fields("perfs", "a: b \"c\"", Some("son'net"), "Corps"));
    }

    #[test]
    fn round_trip_is_byte_identical() {
        for text in [
            RICH,
            "---\nname: a\ndescription: x\n---\n",
            "---\nname: a\ndescription: x\n---",
            "---\nname: a\ndescription: |\n  ligne 1\n\n  ligne 3\nmodel: opus\n---\nCorps sans fin de ligne",
            "Pas d'en-tête\n",
        ] {
            assert_eq!(edit(text, |_| {}), text, "{text:?}");
        }
    }

    #[test]
    fn unknown_keys_comments_and_crlf_kept() {
        let out = edit(RICH, |f| f.description = "Nouvelle description".into());
        assert_eq!(out, RICH.replace("description: >\r\n  Relit les failles\r\n  et les secrets\r\n", "description: Nouvelle description\r\n"));
        let out = edit(RICH, |f| f.prompt = "Autre consigne.\nDeux lignes.".into());
        assert_eq!(out, RICH.replace("Tu es un expert sécurité.\r\n\r\nSois bref.", "Autre consigne.\r\nDeux lignes."));
        let out = edit(RICH, |f| f.name = "secu".into());
        assert_eq!(out, RICH.replace("name: securite", "name: secu"));
    }

    #[test]
    fn only_model_changes() {
        // Ajout : après `tools`.
        let out = edit(RICH, |f| f.model = Some("opus".into()));
        assert_eq!(out, RICH.replace("tools: Read, Grep, Glob\r\n", "tools: Read, Grep, Glob\r\nmodel: opus\r\n"));
        // Modification puis retrait.
        let with = out;
        assert_eq!(edit(&with, |f| f.model = Some("sonnet".into())), RICH.replace("tools: Read, Grep, Glob\r\n", "tools: Read, Grep, Glob\r\nmodel: sonnet\r\n"));
        assert_eq!(edit(&with, |f| f.model = None), RICH);
        assert_eq!(edit(&with, |f| f.model = Some("  ".into())), RICH);
        // Sans `tools` : après la description ; ligne de modèle multi-lignes retirée en entier.
        let text = "---\nname: a\ndescription: x\n---\nP\n";
        assert_eq!(edit(text, |f| f.model = Some("haiku".into())), "---\nname: a\ndescription: x\nmodel: haiku\n---\nP\n");
        assert_eq!(edit("---\nmodel:\n  opus\nname: a\n---\nP\n", |f| f.model = None), "---\nname: a\n---\nP\n");
    }

    #[test]
    fn values_are_quoted_when_needed() {
        let out = edit("---\nname: a\ndescription: x\n---\n", |f| f.description = "Sécurité : failles, secrets # et plus".into());
        assert!(out.contains("description: \"Sécurité : failles, secrets # et plus\"\n"), "{out}");
        let out = edit("---\nname: a\ndescription: x\n---\n", |f| f.description = "a: b\nsuite".into());
        assert!(out.contains("description: \"a: b\\nsuite\"\n"), "{out}");
        assert_eq!(AgentDoc::parse(&out, "a").unwrap().fields().description, "a: b\nsuite");
        assert_eq!(yaml_scalar("true"), "\"true\"");
        assert_eq!(yaml_scalar("42"), "\"42\"");
        assert_eq!(yaml_scalar("claude-opus-5-5"), "claude-opus-5-5");
    }

    #[test]
    fn missing_header_gets_one() {
        let out = edit("Juste un prompt\n", |f| f.description = "Desc".into());
        assert_eq!(out, "---\nname: fichier\ndescription: Desc\n---\nJuste un prompt\n");
        assert!(AgentDoc::parse("---\nname: a\n", "a").is_err());
    }

    #[test]
    fn new_file_content() {
        assert_eq!(
            AgentDoc::new_file(&fields("securite", "Relit les failles", Some("opus"), "Tu es un expert.\r\nSois bref.\n\n")),
            "---\nname: securite\ndescription: Relit les failles\ntools: Read, Grep, Glob\nmodel: opus\n---\n\nTu es un expert.\nSois bref.\n"
        );
        assert_eq!(AgentDoc::new_file(&fields("a", "x", Some(""), "")), "---\nname: a\ndescription: x\ntools: Read, Grep, Glob\n---\n");
    }

    #[test]
    fn invalid_names_and_description() {
        for bad in ["", "Securite", "sécurité", "a b", "a_b", "a.md", "-a", "../a"] {
            assert!(!valid_name(bad), "{bad}");
            assert_eq!(err_code(&validate(&fields(bad, "x", None, "")).unwrap_err()), "review.agentNameInvalid");
        }
        for good in ["a", "securite", "unreal-5", "42"] {
            assert!(valid_name(good), "{good}");
        }
        assert_eq!(err_code(&validate(&fields("a", "  ", None, "")).unwrap_err()), "review.agentDescriptionEmpty");
    }

    #[test]
    fn create_in_project_and_personal() {
        let tmp = tempfile::tempdir().unwrap();
        let claude = tmp.path().join("claude");
        let proj = tmp.path().join("proj");
        std::fs::create_dir_all(&proj).unwrap();
        let f = fields("securite", "Relit", None, "Prompt");
        let plan = plan_save(&claude, Location::Project, Some(&proj), None, &f, None).unwrap();
        assert_eq!(plan.target, proj.join(".claude/agents/securite.md"));
        let saved = apply_save(&plan, None).unwrap();
        assert_eq!(std::fs::read_to_string(&plan.target).unwrap(), AgentDoc::new_file(&f));
        assert_eq!(saved.fingerprint, fingerprint(&std::fs::read(&plan.target).unwrap()));
        assert_eq!(saved.vcs, VcsReport::default());
        // Même nom dans le même emplacement : refusé, même sous un autre nom de fichier.
        let e = plan_save(&claude, Location::Project, Some(&proj), None, &f, None).unwrap_err();
        assert_eq!(err_code(&e), "review.agentNameTaken");
        write(&claude.join("agents/autre.md"), "---\nname: perso\ndescription: x\n---\n");
        let e = plan_save(&claude, Location::Personal, None, None, &fields("perso", "x", None, ""), None).unwrap_err();
        assert_eq!(err_code(&e), "review.agentNameTaken");
        // Le même nom en personnel reste libre.
        let plan = plan_save(&claude, Location::Personal, None, None, &f, None).unwrap();
        assert_eq!(plan.target, claude.join("agents/securite.md"));
        // Projet sans dossier : refusé.
        let e = plan_save(&claude, Location::Project, None, None, &f, None).unwrap_err();
        assert_eq!(err_code(&e), "review.agentNoProject");
    }

    #[test]
    fn written_without_bom() {
        let tmp = tempfile::tempdir().unwrap();
        let f = tmp.path().join("claude/agents/a.md");
        write(&f, "\u{feff}---\nname: a\ndescription: x\n---\nP\n");
        let opened = open(&f).unwrap();
        let mut fl = opened.fields.clone();
        fl.description = "y".into();
        let plan = plan_save(&tmp.path().join("claude"), Location::Personal, None, Some(&f), &fl, Some(&opened.fingerprint)).unwrap();
        apply_save(&plan, None).unwrap();
        assert_eq!(std::fs::read(&f).unwrap(), b"---\nname: a\ndescription: y\n---\nP\n");
    }

    #[test]
    fn fingerprint_conflict() {
        let tmp = tempfile::tempdir().unwrap();
        let claude = tmp.path().join("claude");
        let f = claude.join("agents/a.md");
        write(&f, "---\nname: a\ndescription: x\n---\nP\n");
        let opened = open(&f).unwrap();
        write(&f, "---\nname: a\ndescription: changé ailleurs\n---\nP\n");
        let e = plan_save(&claude, Location::Personal, None, Some(&f), &opened.fields, Some(&opened.fingerprint)).unwrap_err();
        assert_eq!(err_code(&e), "review.agentChanged");
        let e = delete(&f, &claude, &opened.fingerprint, None).unwrap_err();
        assert_eq!(err_code(&e), "review.agentChanged");
        assert!(f.exists());
        // Fichier disparu depuis l'ouverture : conflit aussi.
        std::fs::remove_file(&f).unwrap();
        let e = plan_save(&claude, Location::Personal, None, Some(&f), &opened.fields, Some(&opened.fingerprint)).unwrap_err();
        assert_eq!(err_code(&e), "review.agentChanged");
    }

    #[test]
    fn rename_writes_new_file_and_removes_old() {
        let tmp = tempfile::tempdir().unwrap();
        let claude = tmp.path().join("claude");
        let proj = tmp.path().join("proj");
        let old = proj.join(".claude/agents/securite.md");
        write(&old, RICH);
        let opened = open(&old).unwrap();
        let mut fl = opened.fields.clone();
        fl.name = "secu".into();
        let plan = plan_save(&claude, Location::Project, Some(&proj), Some(&old), &fl, Some(&opened.fingerprint)).unwrap();
        assert!(plan.renamed());
        let saved = apply_save(&plan, None).unwrap();
        assert!(!old.exists());
        assert_eq!(Path::new(&saved.path), proj.join(".claude").join("agents").join("secu.md"));
        assert_eq!(std::fs::read_to_string(proj.join(".claude/agents/secu.md")).unwrap(), RICH.replace("name: securite", "name: secu"));
        // Vers un nom déjà pris : refusé.
        write(&proj.join(".claude/agents/autre.md"), "---\nname: autre\ndescription: x\n---\n");
        let opened = open(&proj.join(".claude/agents/secu.md")).unwrap();
        let mut fl = opened.fields.clone();
        fl.name = "autre".into();
        let e = plan_save(&claude, Location::Project, Some(&proj), Some(Path::new(&opened.path)), &fl, Some(&opened.fingerprint)).unwrap_err();
        assert_eq!(err_code(&e), "review.agentNameTaken");
    }

    #[test]
    fn paths_outside_agents_dirs_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let claude = tmp.path().join("claude");
        let f = tmp.path().join("proj/src/a.md");
        write(&f, "---\nname: a\ndescription: x\n---\n");
        let fp = fingerprint(&std::fs::read(&f).unwrap());
        let fl = fields("a", "y", None, "");
        assert_eq!(err_code(&plan_save(&claude, Location::Project, None, Some(&f), &fl, Some(&fp)).unwrap_err()), "review.agentOutside");
        assert_eq!(err_code(&delete(&f, &claude, &fp, None).unwrap_err()), "review.agentOutside");
        assert!(f.exists());
        // Emplacement qui ne correspond pas au dossier, mauvaise extension, chemin avec `..`.
        let personal = claude.join("agents/a.md");
        write(&personal, "---\nname: a\ndescription: x\n---\n");
        assert_eq!(writable_location(&personal, &claude), Some(Location::Personal));
        assert_eq!(err_code(&plan_save(&claude, Location::Project, None, Some(&personal), &fl, None).unwrap_err()), "review.agentOutside");
        assert_eq!(writable_location(&tmp.path().join("p/.claude/agents/a.txt"), &claude), None);
        assert_eq!(writable_location(&tmp.path().join("p/.claude/agents/../a.md"), &claude), None);
        assert_eq!(writable_location(&tmp.path().join("p/.claude/agents/sub/a.md"), &claude), None);
        assert_eq!(writable_location(&tmp.path().join("p/.claude/agents/a.md"), &claude), Some(Location::Project));
        assert_eq!(writable_location(Path::new("rel/.claude/agents/a.md"), &claude), None);
    }

    #[test]
    fn delete_without_vcs() {
        let tmp = tempfile::tempdir().unwrap();
        let claude = tmp.path().join("claude");
        let f = claude.join("agents/a.md");
        write(&f, "---\nname: a\ndescription: x\n---\n");
        let opened = open(&f).unwrap();
        assert_eq!(delete(&f, &claude, &opened.fingerprint, None).unwrap(), VcsReport::default());
        assert!(!f.exists());
    }

    /// Perforce simulé : enregistre les commandes, fichiers suivis donnés.
    struct FakeP4 {
        tracked: Vec<PathBuf>,
        opened: Vec<PathBuf>,
        log: std::cell::RefCell<Vec<String>>,
    }

    impl FakeP4 {
        fn new(tracked: &[&Path], opened: &[&Path]) -> Self {
            Self { tracked: tracked.iter().map(|p| p.to_path_buf()).collect(), opened: opened.iter().map(|p| p.to_path_buf()).collect(), log: Default::default() }
        }
        fn name(p: &Path) -> String {
            p.file_name().unwrap().to_string_lossy().into_owned()
        }
        fn log(&self) -> Vec<String> {
            self.log.borrow().clone()
        }
    }

    impl P4 for FakeP4 {
        fn state(&self, path: &Path) -> Result<crate::vcs::p4::FileState, String> {
            Ok(crate::vcs::p4::FileState { tracked: self.tracked.iter().any(|t| t == path), opened: self.opened.iter().any(|t| t == path).then(|| "edit".to_string()) })
        }
        fn open(&self, verb: &str, path: &Path) -> Result<(), String> {
            // `p4 add` après écriture, `p4 edit` avant : vérifié par la présence du fichier.
            self.log.borrow_mut().push(format!("{verb} {} exists={}", Self::name(path), path.exists()));
            if verb == "delete" {
                std::fs::remove_file(path).unwrap();
            }
            Ok(())
        }
        fn move_to(&self, from: &Path, to: &Path) -> Result<(), String> {
            self.log.borrow_mut().push(format!("move {} {}", Self::name(from), Self::name(to)));
            std::fs::rename(from, to).unwrap();
            Ok(())
        }
        fn revert(&self, path: &Path) -> Result<(), String> {
            self.log.borrow_mut().push(format!("revert {}", Self::name(path)));
            Ok(())
        }
    }

    #[test]
    fn p4_edit_add_move_delete() {
        let tmp = tempfile::tempdir().unwrap();
        let claude = tmp.path().join("claude");
        let proj = tmp.path().join("proj");
        let dir = proj.join(".claude/agents");
        let a = dir.join("a.md");
        write(&a, "---\nname: a\ndescription: x\n---\n");

        // Fichier suivi modifié : `p4 edit` avant l'écriture.
        let p4 = FakeP4::new(&[&a], &[]);
        let o = open(&a).unwrap();
        let plan = plan_save(&claude, Location::Project, Some(&proj), Some(&a), &fields("a", "y", None, ""), Some(&o.fingerprint)).unwrap();
        let saved = apply_save(&plan, Some(&p4)).unwrap();
        assert_eq!(p4.log(), ["edit a.md exists=true"]);
        assert_eq!(saved.vcs.actions.iter().map(|x| x.verb.as_str()).collect::<Vec<_>>(), ["edit"]);

        // Déjà ouvert : rien.
        let p4 = FakeP4::new(&[&a], &[&a]);
        let o = open(&a).unwrap();
        let plan = plan_save(&claude, Location::Project, Some(&proj), Some(&a), &fields("a", "z", None, ""), Some(&o.fingerprint)).unwrap();
        apply_save(&plan, Some(&p4)).unwrap();
        assert!(p4.log().is_empty());

        // Création : `p4 add` après l'écriture.
        let p4 = FakeP4::new(&[], &[]);
        let plan = plan_save(&claude, Location::Project, Some(&proj), None, &fields("b", "x", None, ""), None).unwrap();
        apply_save(&plan, Some(&p4)).unwrap();
        assert_eq!(p4.log(), ["add b.md exists=true"]);

        // Renommage d'un fichier suivi : `p4 edit` puis `p4 move`, contenu écrit à la nouvelle place.
        let p4 = FakeP4::new(&[&a], &[]);
        let o = open(&a).unwrap();
        let plan = plan_save(&claude, Location::Project, Some(&proj), Some(&a), &fields("c", "z", None, ""), Some(&o.fingerprint)).unwrap();
        apply_save(&plan, Some(&p4)).unwrap();
        assert_eq!(p4.log(), ["edit a.md exists=true", "move a.md c.md"]);
        assert!(!a.exists());
        assert!(std::fs::read_to_string(dir.join("c.md")).unwrap().contains("name: c\n"));

        // Renommage d'un fichier inconnu de p4 : nouveau fichier ajouté, ancien supprimé.
        let p4 = FakeP4::new(&[], &[]);
        let b = dir.join("b.md");
        let o = open(&b).unwrap();
        let plan = plan_save(&claude, Location::Project, Some(&proj), Some(&b), &fields("d", "x", None, ""), Some(&o.fingerprint)).unwrap();
        apply_save(&plan, Some(&p4)).unwrap();
        assert_eq!(p4.log(), ["add d.md exists=true"]);
        assert!(!b.exists());

        // Suppression d'un fichier suivi et ouvert : `p4 revert` puis `p4 delete`.
        let c = dir.join("c.md");
        let p4 = FakeP4::new(&[&c], &[&c]);
        let o = open(&c).unwrap();
        let report = delete(&c, &claude, &o.fingerprint, Some(&p4)).unwrap();
        assert_eq!(p4.log(), ["revert c.md", "delete c.md exists=true"]);
        assert_eq!(report.actions.len(), 2);
        assert!(!c.exists());
    }
}

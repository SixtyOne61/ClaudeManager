//! Module Skills : propositions de skills (voir GLOSSARY.md, « Terminer », « Analyse de fin de
//! conversation », « Proposition de skill », et `.scratch/propositions-skills/spec.md`).
//!
//! Quand l'utilisateur termine une conversation (`/kill-and-check-skill`), l'interface
//! (`src/modules/skills/analysis.ts`) tape dans le
//! terminal intégré de la conversation la question de [`analysis_prompt`] (ADR 0003), attend
//! la fin du tour, puis [`record_reply`] lit la réponse dans le `.jsonl` et la rattache à une
//! proposition. Le comptage se fait donc au fil de l'eau, sans autre appel au modèle.
//!
//! Les propositions sont gardées dans `skill-proposals.json` (à part de `config.json`, que
//! `save_config` réécrit en entier). Une proposition refusée ou déjà créée est gardée pour ne
//! jamais être reproposée ; les demandes qui s'y rattachent ne sont pas comptées.
//!
//! Rappel : dû quand la dernière revue date d'au moins `window_days` jours (ou n'a jamais eu
//! lieu) et qu'une proposition en attente compte au moins `threshold` occurrences dans les
//! `window_days` derniers jours ([`listing`]).

use crate::config::{write_atomic, SkillSettings};
use crate::conversation::{read_chunk, Entry, Meta};
use crate::handoff::last_reply;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Marqueur en tête de la question : explique ce message si la conversation est reprise.
pub const MARKER: &str = "[Analyse de fin de conversation]";

const DAY_MS: u64 = 24 * 60 * 60 * 1000;

/// Confiance minimale (sur 5) pour enregistrer un verdict `nouveau`.
pub const MIN_NEW_CONFIDENCE: u8 = 4;
/// Confiance retenue quand la réponse n'en donne pas (ou une invalide).
const DEFAULT_CONFIDENCE: u8 = 3;
/// Durées de vie du cache de prompt : au-delà, la conversation est relue sans cache. Claude
/// Code écrit selon les cas un cache de 5 minutes ou d'une heure (lu dans le `.jsonl`).
pub const CACHE_TTL_5M_MS: u64 = 5 * 60 * 1000;
pub const CACHE_TTL_1H_MS: u64 = 60 * 60 * 1000;
/// Taille de contexte (jetons) au-delà de laquelle une relecture sans cache coûte cher.
pub const LARGE_CONTEXT_TOKENS: u64 = 60_000;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    #[default]
    Pending,
    Refused,
    Created,
}

/// Une demande repérée dans une conversation.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Occurrence {
    /// Moment de l'analyse (ms depuis l'époque Unix).
    pub at: u64,
    /// Dossier du projet (le parent pour un worktree).
    pub project: String,
    pub session_id: String,
    pub summary: String,
    /// Racine de la chaîne de hand-off de la conversation : clé de déduplication. Vide dans
    /// un ancien fichier : on utilise alors `session_id`.
    pub chain: String,
}

impl Occurrence {
    /// Clé de déduplication : une conversation et ses suites comptent pour une occurrence.
    fn key(&self) -> &str {
        if self.chain.is_empty() {
            &self.session_id
        } else {
            &self.chain
        }
    }
}

/// Groupe de demandes semblables.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Proposal {
    pub id: String,
    pub name: String,
    pub description: String,
    pub status: Status,
    pub created_at: u64,
    pub occurrences: Vec<Occurrence>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Store {
    pub proposals: Vec<Proposal>,
    /// Dernière ouverture de la fenêtre « Skills proposés » (ms), `None` : jamais.
    pub last_review: Option<u64>,
}

/// Réponse de l'analyse.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    None,
    /// `confidence` : de 1 à 5.
    Existing { id: String, summary: String, confidence: u8 },
    New { name: String, description: String, summary: String, confidence: u8 },
}

// ---- Fichier ------------------------------------------------------------------------------

/// Propositions gardées en mémoire, et leur fichier.
pub struct SkillStore {
    path: PathBuf,
    store: Mutex<Store>,
}

impl SkillStore {
    pub fn load(app_dir: &Path) -> Self {
        let path = app_dir.join("skill-proposals.json");
        let store = fs::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        Self { path, store: Mutex::new(store) }
    }

    pub fn get(&self) -> Store {
        self.store.lock().unwrap().clone()
    }

    /// Modifie les propositions et les enregistre si elles ont changé.
    pub fn update<R>(&self, change: impl FnOnce(&mut Store) -> R) -> Result<R, String> {
        let mut store = self.store.lock().unwrap();
        let before = store.clone();
        let r = change(&mut store);
        if *store != before {
            let text = serde_json::to_string_pretty(&*store).map_err(|e| e.to_string())?;
            write_atomic(&self.path, text.as_bytes()).map_err(|e| e.to_string())?;
        }
        Ok(r)
    }
}

// ---- Règles -------------------------------------------------------------------------------

/// Retire les occurrences de plus de `window_days` jours ; une proposition en attente qui
/// n'en a plus disparaît (refusées et créées sont gardées).
pub fn purge(store: &mut Store, now: u64, window_days: u32) {
    let since = now.saturating_sub(window_days as u64 * DAY_MS);
    for p in &mut store.proposals {
        p.occurrences.retain(|o| o.at >= since);
    }
    store.proposals.retain(|p| p.status != Status::Pending || !p.occurrences.is_empty());
}

/// Identifiant libre suivant (`p1`, `p2`…) : court, facile à recopier pour l'agent.
fn next_id(store: &Store) -> String {
    let max = store.proposals.iter().filter_map(|p| p.id.strip_prefix('p')?.parse::<u32>().ok()).max().unwrap_or(0);
    format!("p{}", max + 1)
}

/// Filtre un verdict avant de l'enregistrer : un `nouveau` peu sûr (confiance sous
/// [`MIN_NEW_CONFIDENCE`]) ou dont le nom est celui d'un skill ou d'une commande déjà
/// disponible (`skills`, sans tenir compte de la casse) devient `aucun`. Un `existant` est
/// gardé quelle que soit sa confiance : il compte pour une proposition déjà repérée.
pub fn screen(verdict: Verdict, skills: &[String]) -> Verdict {
    match verdict {
        Verdict::New { confidence, .. } if confidence < MIN_NEW_CONFIDENCE => Verdict::None,
        Verdict::New { ref name, .. } if name_taken(name, skills) => Verdict::None,
        v => v,
    }
}

/// `name` est celui d'un skill ou d'une commande disponible (un skill de plugin
/// `plugin:nom` compte aussi par son nom seul).
fn name_taken(name: &str, skills: &[String]) -> bool {
    let name = name.trim().trim_start_matches('/');
    skills.iter().any(|s| s.eq_ignore_ascii_case(name) || s.rsplit(':').next().is_some_and(|short| short.eq_ignore_ascii_case(name)))
}

/// Rattache un verdict (déjà passé par [`screen`]). `chain` : racine de la chaîne de
/// hand-off de la conversation, clé de déduplication. Renvoie l'identifiant de la
/// proposition touchée, ou `None` (verdict « aucun », identifiant inconnu, proposition
/// refusée ou créée).
///
/// Une conversation (ou une autre de sa chaîne) déjà comptée dans une proposition en
/// attente : sa nouvelle occurrence remplace l'ancienne, et une proposition en attente qui
/// n'a plus d'occurrence disparaît.
pub fn record(store: &mut Store, verdict: Verdict, project: &str, session_id: &str, chain: &str, now: u64) -> Option<String> {
    let occurrence = |summary: String| Occurrence {
        at: now,
        project: project.to_string(),
        session_id: session_id.to_string(),
        summary,
        chain: chain.to_string(),
    };
    let id = match &verdict {
        Verdict::None => return None,
        Verdict::Existing { id, .. } => {
            let p = store.proposals.iter().find(|p| p.id == *id)?;
            if p.status != Status::Pending {
                return None;
            }
            id.clone()
        }
        Verdict::New { .. } => next_id(store),
    };
    // Retire l'occurrence précédente de cette conversation (ou de sa chaîne).
    for p in store.proposals.iter_mut().filter(|p| p.status == Status::Pending) {
        p.occurrences.retain(|o| o.key() != chain);
    }
    match verdict {
        Verdict::None => return None,
        Verdict::Existing { summary, .. } => {
            store.proposals.iter_mut().find(|p| p.id == id)?.occurrences.push(occurrence(summary));
        }
        Verdict::New { name, description, summary, .. } => store.proposals.push(Proposal {
            id: id.clone(),
            name,
            description,
            status: Status::Pending,
            created_at: now,
            occurrences: vec![occurrence(summary)],
        }),
    }
    store.proposals.retain(|p| p.status != Status::Pending || !p.occurrences.is_empty());
    Some(id)
}

/// Occurrences d'une proposition dans la fenêtre.
pub fn count_in_window(p: &Proposal, now: u64, window_days: u32) -> usize {
    let since = now.saturating_sub(window_days as u64 * DAY_MS);
    p.occurrences.iter().filter(|o| o.at >= since).count()
}

/// Le rappel est dû : revue ancienne (ou jamais faite) et une proposition au seuil.
pub fn reminder_due(store: &Store, now: u64, settings: &SkillSettings) -> bool {
    let review_old = store.last_review.is_none_or(|t| now.saturating_sub(t) >= settings.window_days as u64 * DAY_MS);
    review_old
        && store
            .proposals
            .iter()
            .any(|p| p.status == Status::Pending && count_in_window(p, now, settings.window_days) >= settings.threshold as usize)
}

/// Portée proposée : `Some(projet)` si toutes les occurrences viennent du même projet, sinon
/// `None` (skill de l'utilisateur).
pub fn proposed_scope(p: &Proposal) -> Option<String> {
    let first = p.occurrences.first()?.project.clone();
    p.occurrences.iter().all(|o| same_path(&o.project, &first)).then_some(first)
}

fn same_path(a: &str, b: &str) -> bool {
    let norm = |s: &str| s.trim_end_matches(['\\', '/']).replace('/', "\\").to_lowercase();
    norm(a) == norm(b)
}

/// Projet d'une conversation : le dossier parent pour un worktree, sinon `cwd`.
pub fn project_of(cwd: &str) -> String {
    crate::worktrees::detect(cwd).map(|(parent, _)| parent).unwrap_or_else(|| cwd.to_string())
}

// ---- Question et réponse ------------------------------------------------------------------

/// Question tapée dans la conversation. `skills` : skills et commandes déjà disponibles
/// (noms) ; `used` : skills que l'agent a lancés pendant la conversation ; les propositions
/// connues (toutes, pour que l'agent ne repropose pas une refusée).
pub fn analysis_prompt(skills: &[String], used: &[String], store: &Store) -> String {
    let mut out = format!(
        "{MARKER} Cette conversation est terminée. Sans lancer aucun outil, dis-moi si ce que je t'ai demandé ici pourrait devenir un skill réutilisable : une tâche que je risque de redemander, avec des étapes, des conventions ou un savoir qui ne se devinent pas. Si je t'ai demandé plusieurs choses, retiens seulement celle qui se prête le mieux à un skill.\n\n\
         Dans le doute, réponds {{\"verdict\":\"aucun\"}} : la plupart des conversations ne justifient pas un skill. Ne comptent pas, par exemple :\n\
         - corriger un bug précis ;\n\
         - expliquer du code ou répondre à une question ;\n\
         - une tâche liée à ce seul changement, qui ne se refera pas telle quelle ;\n\
         - une demande déjà couverte par un skill ou une commande déjà disponible."
    );
    if skills.is_empty() {
        out.push_str("\n\nSkills et commandes déjà disponibles : aucun.");
    } else {
        out.push_str(&format!("\n\nSkills et commandes déjà disponibles : {}.", skills.join(", ")));
    }
    if !used.is_empty() {
        out.push_str(&format!(
            "\n\nSkills que tu as lancés pendant cette conversation : {}. Si l'un d'eux couvre déjà ma demande principale, réponds {{\"verdict\":\"aucun\"}} ; s'il n'a servi qu'à côté (méthode de travail, question annexe), juge ma demande sans en tenir compte.",
            used.join(", ")
        ));
    }
    if store.proposals.is_empty() {
        out.push_str("\n\nPropositions déjà repérées : aucune.");
    } else {
        out.push_str("\n\nPropositions déjà repérées (si ma demande correspond à l'une d'elles, même refusée, rattache-la) :");
        for p in &store.proposals {
            out.push_str(&format!("\n- {} : {} — {}", p.id, p.name, p.description));
        }
    }
    out.push_str(
        "\n\nRéponds uniquement par un objet JSON, sur une ligne, de l'une de ces formes :\n\
         {\"verdict\":\"aucun\"}\n\
         {\"verdict\":\"existant\",\"proposition\":\"<id>\",\"resume\":\"<ma demande en une phrase>\",\"confiance\":<1 à 5>}\n\
         {\"verdict\":\"nouveau\",\"nom\":\"<nom-du-skill en kebab-case>\",\"description\":\"<ce que ferait le skill, une ou deux phrases>\",\"resume\":\"<ma demande en une phrase>\",\"confiance\":<1 à 5>}\n\n\
         « confiance » dit à quel point tu es sûr que cette tâche reviendra et mérite un skill (5 : certain). \
         Si un skill ou une commande déjà disponible couvre ma demande, réponds {\"verdict\":\"aucun\"}. \
         « existant » sert uniquement à rattacher ma demande à l'une des propositions déjà repérées : \
         « proposition » prend alors son identifiant (p1, p2…), jamais le nom d'un skill.",
    );
    out
}

/// Premier objet JSON d'un texte (bloc ```json``` ou accolades), tolérant le texte autour.
fn first_json_object(text: &str) -> Option<serde_json::Value> {
    let bytes = text.as_bytes();
    let mut start = 0;
    while let Some(i) = text[start..].find('{').map(|i| i + start) {
        let mut depth = 0i32;
        let mut in_str = false;
        let mut escaped = false;
        for (j, &b) in bytes.iter().enumerate().skip(i) {
            if in_str {
                match b {
                    _ if escaped => escaped = false,
                    b'\\' => escaped = true,
                    b'"' => in_str = false,
                    _ => {}
                }
                continue;
            }
            match b {
                b'"' => in_str = true,
                b'{' => depth += 1,
                b'}' => {
                    depth -= 1;
                    if depth == 0 {
                        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&text[i..=j]) {
                            if v.is_object() {
                                return Some(v);
                            }
                        }
                        break;
                    }
                }
                _ => {}
            }
        }
        start = i + 1;
    }
    None
}

/// Lit le verdict d'une réponse. `None` : réponse illisible.
pub fn parse_verdict(reply: &str) -> Option<Verdict> {
    let v = first_json_object(reply)?;
    let field = |k: &str| v.get(k).and_then(|x| x.as_str()).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    // Entier de 1 à 5 (nombre ou texte) ; absent ou invalide : DEFAULT_CONFIDENCE.
    let confidence = v
        .get("confiance")
        .and_then(|c| c.as_u64().or_else(|| c.as_str()?.trim().parse().ok()))
        .filter(|c| (1..=5).contains(c))
        .map_or(DEFAULT_CONFIDENCE, |c| c as u8);
    match field("verdict")?.to_lowercase().as_str() {
        "aucun" => Some(Verdict::None),
        "existant" => Some(Verdict::Existing { id: field("proposition")?, summary: field("resume").unwrap_or_default(), confidence }),
        "nouveau" => Some(Verdict::New {
            name: field("nom")?,
            description: field("description").unwrap_or_default(),
            summary: field("resume").unwrap_or_default(),
            confidence,
        }),
        _ => None,
    }
}

/// Lit dans le `.jsonl` le verdict de la réponse à la question. `None` : pas de réponse
/// lisible (encore en cours d'écriture, ou invalide).
pub fn read_verdict(transcript: &Path, prompt: &str) -> Option<Verdict> {
    let entries: Vec<Entry> = read_chunk(transcript, 0, 0).entries;
    parse_verdict(&last_reply(&entries, prompt)?)
}

// ---- Analyser ou non ----------------------------------------------------------------------

/// L'utilisateur a lui-même tapé une commande `/…` qui n'est pas une commande intégrée
/// (`builtins` : leurs noms, sans `/`) : la tâche est déjà outillée. Les skills lancés par
/// l'agent de lui-même ne comptent pas ici (souvent sans rapport avec la demande : TDD,
/// grilling…) ; ils sont cités dans la question ([`skills_used_by_agent`]).
pub fn used_command(entries: &[Entry], builtins: &HashSet<String>) -> bool {
    entries.iter().any(|e| match e {
        Entry::User { text, command: true, .. } => {
            let name = text.split_whitespace().next().unwrap_or("").trim_start_matches('/');
            !name.is_empty() && !builtins.contains(&name.to_lowercase())
        }
        _ => false,
    })
}

/// Skills que l'agent a lancés de lui-même (outil `Skill`), sans doublon, dans l'ordre.
pub fn skills_used_by_agent(entries: &[Entry]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for e in entries {
        if let Entry::Tool { name, title, .. } = e {
            let skill = title.trim();
            if name == "Skill" && !skill.is_empty() && !out.iter().any(|s| s == skill) {
                out.push(skill.to_string());
            }
        }
    }
    out
}

/// Durée de vie du cache de prompt de la conversation : une heure si Claude Code l'écrit
/// ainsi (`ephemeral_1h_input_tokens`), sinon 5 minutes (aussi quand on ne sait pas).
pub fn cache_ttl_ms(meta: &Meta) -> u64 {
    if meta.cache_1h == Some(true) {
        CACHE_TTL_1H_MS
    } else {
        CACHE_TTL_5M_MS
    }
}

/// Le cache de prompt a probablement expiré sur une grosse conversation : la dernière
/// réponse date de plus que la durée de vie du cache ([`cache_ttl_ms`]) et son contexte
/// dépasse [`LARGE_CONTEXT_TOKENS`]. Sans horodatage ou sans consommation lisible : `false`
/// (on analyse).
pub fn cache_expired_on_large(meta: &Meta, now: u64) -> bool {
    let (Some(at), Some(u)) = (meta.usage_at, meta.usage.as_ref()) else { return false };
    let context = u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens;
    now.saturating_sub(at) > cache_ttl_ms(meta) && context > LARGE_CONTEXT_TOKENS
}

/// L'analyse de fin de conversation vaut la peine pour ce `.jsonl` : pas de commande déjà
/// tapée par l'utilisateur, et pas une grosse conversation dont le cache a expiré. Un gros
/// fichier n'est lu que sur sa fin (`read_chunk`) : une commande tapée tout au début peut y
/// échapper.
pub fn should_analyse(transcript: &Path, builtins: &HashSet<String>, now: u64) -> bool {
    let chunk = read_chunk(transcript, 0, 0);
    !used_command(&chunk.entries, builtins) && !cache_expired_on_large(&chunk.meta, now)
}

/// Premier message de la conversation qui crée le skill.
pub fn creation_message(p: &Proposal, project_scope: bool) -> String {
    let scope = if project_scope {
        "dans ce projet (`.claude/skills/`)"
    } else {
        "pour moi, dans tous mes projets (`~/.claude/skills/`)"
    };
    let mut out = format!(
        "/skill-creator Crée un skill « {} » {scope}.\n\nCe qu'il ferait : {}\n\nJe l'ai demandé {} fois récemment :",
        p.name,
        p.description,
        p.occurrences.len()
    );
    for o in &p.occurrences {
        out.push_str(&format!("\n- {}", if o.summary.is_empty() { "(sans résumé)" } else { &o.summary }));
    }
    out.push_str("\n\nRelis avec moi ce qui ne se devine pas (étapes, conventions, pièges) avant d'écrire le skill.");
    out
}

// ---- Liste pour l'interface ---------------------------------------------------------------

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProposalView {
    #[serde(flatten)]
    pub proposal: Proposal,
    /// Occurrences dans la fenêtre.
    pub count: usize,
    /// Projet proposé pour un skill de projet (toutes les occurrences y sont), sinon `None`.
    pub project_scope: Option<String>,
    /// Dossier de la conversation de création pour un skill de l'utilisateur : projet de
    /// l'occurrence la plus récente.
    pub latest_project: Option<String>,
}

#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Listing {
    /// Propositions en attente, celles au seuil d'abord (puis par nombre d'occurrences).
    pub proposals: Vec<ProposalView>,
    pub due: bool,
    pub threshold: u32,
}

pub fn listing(store: &Store, now: u64, settings: &SkillSettings) -> Listing {
    let mut proposals: Vec<ProposalView> = store
        .proposals
        .iter()
        .filter(|p| p.status == Status::Pending)
        .map(|p| ProposalView {
            count: count_in_window(p, now, settings.window_days),
            project_scope: proposed_scope(p),
            latest_project: p.occurrences.iter().max_by_key(|o| o.at).map(|o| o.project.clone()),
            proposal: p.clone(),
        })
        .collect();
    proposals.sort_by(|a, b| b.count.cmp(&a.count).then(b.proposal.created_at.cmp(&a.proposal.created_at)));
    Listing { proposals, due: reminder_due(store, now, settings), threshold: settings.threshold }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> SkillSettings {
        SkillSettings { enabled: true, window_days: 7, threshold: 3 }
    }

    fn new(name: &str) -> Verdict {
        Verdict::New { name: name.into(), description: "d".into(), summary: "s".into(), confidence: 5 }
    }

    fn existing(id: &str) -> Verdict {
        Verdict::Existing { id: id.into(), summary: "s".into(), confidence: 5 }
    }

    /// Rattachement d'une conversation sans hand-off (sa chaîne est elle-même).
    fn rec(s: &mut Store, v: Verdict, project: &str, session_id: &str, now: u64) -> Option<String> {
        record(s, v, project, session_id, session_id, now)
    }

    #[test]
    fn parses_verdicts() {
        assert_eq!(parse_verdict(r#"{"verdict":"aucun"}"#), Some(Verdict::None));
        assert_eq!(
            parse_verdict("Voici :\n```json\n{\"verdict\":\"existant\",\"proposition\":\"p2\",\"resume\":\"fait la release\",\"confiance\":2}\n```"),
            Some(Verdict::Existing { id: "p2".into(), summary: "fait la release".into(), confidence: 2 })
        );
        assert_eq!(
            parse_verdict(r#"{"verdict":"nouveau","nom":"notes-de-version","description":"Rédige {les} notes","resume":"r","confiance":5}"#),
            Some(Verdict::New { name: "notes-de-version".into(), description: "Rédige {les} notes".into(), summary: "r".into(), confidence: 5 })
        );
        // Accolades avant l'objet, verdict inconnu, champs manquants, pas de JSON.
        assert_eq!(parse_verdict(r#"texte {pas du json} puis {"verdict":"aucun"}"#), Some(Verdict::None));
        assert_eq!(parse_verdict(r#"{"verdict":"peut-être"}"#), None);
        assert_eq!(parse_verdict(r#"{"verdict":"nouveau"}"#), None);
        assert_eq!(parse_verdict(r#"{"verdict":"existant"}"#), None);
        assert_eq!(parse_verdict("Aucun skill ici."), None);
    }

    #[test]
    fn parses_confidence() {
        let conf = |json: &str| match parse_verdict(json) {
            Some(Verdict::New { confidence, .. }) | Some(Verdict::Existing { confidence, .. }) => confidence,
            v => panic!("{v:?}"),
        };
        assert_eq!(conf(r#"{"verdict":"nouveau","nom":"a","confiance":4}"#), 4);
        assert_eq!(conf(r#"{"verdict":"nouveau","nom":"a","confiance":"5"}"#), 5);
        // Absente ou hors bornes : 3.
        assert_eq!(conf(r#"{"verdict":"nouveau","nom":"a"}"#), 3);
        assert_eq!(conf(r#"{"verdict":"nouveau","nom":"a","confiance":0}"#), 3);
        assert_eq!(conf(r#"{"verdict":"existant","proposition":"p1","confiance":9}"#), 3);
        assert_eq!(conf(r#"{"verdict":"existant","proposition":"p1","confiance":-1}"#), 3);
        assert_eq!(conf(r#"{"verdict":"existant","proposition":"p1","confiance":4.5}"#), 3);
    }

    #[test]
    fn screens_unsure_or_taken_new() {
        let with = |confidence: u8| Verdict::New { name: "release".into(), description: "d".into(), summary: "s".into(), confidence };
        let none: &[String] = &[];
        // Confiance sous 4, ou absente (3) : ignoré.
        assert_eq!(screen(with(3), none), Verdict::None);
        assert_eq!(screen(parse_verdict(r#"{"verdict":"nouveau","nom":"x"}"#).unwrap(), none), Verdict::None);
        assert_eq!(screen(with(4), none), with(4));
        // Nom déjà pris (sans tenir compte de la casse, ou nom court d'un skill de plugin).
        assert_eq!(screen(with(5), &["Release".into()]), Verdict::None);
        assert_eq!(screen(with(5), &["outils:release".into()]), Verdict::None);
        assert_eq!(screen(with(5), &["autre".into()]), with(5));
        // « existant » gardé quelle que soit la confiance.
        let ex = Verdict::Existing { id: "p1".into(), summary: "s".into(), confidence: 1 };
        assert_eq!(screen(ex.clone(), none), ex);
        // Enregistré : un nouveau avec 4, rien avec 3.
        let mut s = Store::default();
        assert_eq!(rec(&mut s, screen(with(3), none), "p", "s1", 1), None);
        assert_eq!(rec(&mut s, screen(with(4), none), "p", "s1", 1), Some("p1".into()));
    }

    #[test]
    fn same_conversation_replaces_its_occurrence() {
        let mut s = Store::default();
        // Deux « nouveau » pour la même conversation : une seule proposition.
        rec(&mut s, new("a"), "p", "s1", 1);
        assert_eq!(rec(&mut s, new("b"), "p", "s1", 2), Some("p2".into()));
        assert_eq!(s.proposals.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), vec!["b"]);
        // Rattachée ailleurs : l'occurrence déménage, la proposition vide disparaît.
        rec(&mut s, new("c"), "p", "s2", 3);
        rec(&mut s, existing("p3"), "p", "s1", 4);
        assert_eq!(s.proposals.iter().map(|p| (p.id.as_str(), p.occurrences.len())).collect::<Vec<_>>(), vec![("p3", 2)]);
        // Rattachée à sa propre proposition, seule occurrence : la proposition reste.
        rec(&mut s, new("d"), "p", "s3", 5);
        assert_eq!(rec(&mut s, existing("p4"), "p", "s3", 6), Some("p4".into()));
        assert_eq!(s.proposals.iter().find(|p| p.id == "p4").unwrap().occurrences.len(), 1);
        // « aucun » ou proposition refusée : l'occurrence précédente est gardée.
        rec(&mut s, Verdict::None, "p", "s3", 7);
        s.proposals[0].status = Status::Refused;
        assert_eq!(rec(&mut s, existing("p3"), "p", "s3", 8), None);
        assert_eq!(s.proposals.iter().find(|p| p.id == "p4").unwrap().occurrences.len(), 1);
    }

    #[test]
    fn handoff_chain_counts_once() {
        let mut s = Store::default();
        record(&mut s, new("release"), "p", "parente", "parente", 1);
        record(&mut s, existing("p1"), "p", "suite", "parente", 2);
        let occ = &s.proposals[0].occurrences;
        assert_eq!(occ.len(), 1);
        // L'occurrence garde l'identifiant réel de la conversation.
        assert_eq!((occ[0].session_id.as_str(), occ[0].chain.as_str()), ("suite", "parente"));
    }

    #[test]
    fn old_file_without_chain_is_readable() {
        let json = r#"{"proposals":[{"id":"p1","name":"a","description":"d","status":"pending","createdAt":1,
            "occurrences":[{"at":1,"project":"p","sessionId":"s1","summary":"x"}]}],"lastReview":null}"#;
        let mut s: Store = serde_json::from_str(json).unwrap();
        assert_eq!(s.proposals[0].occurrences[0].chain, "");
        // Sa clé est son session_id : la même conversation la remplace.
        rec(&mut s, existing("p1"), "p", "s1", 2);
        assert_eq!(s.proposals[0].occurrences.len(), 1);
    }

    fn entries(lines: &[serde_json::Value]) -> (Vec<Entry>, Meta) {
        let (mut out, mut meta) = (Vec::new(), Meta::default());
        for (i, l) in lines.iter().enumerate() {
            crate::conversation::parse_line_meta(&l.to_string(), i as u32, &mut out, &mut meta);
        }
        (out, meta)
    }

    fn user(text: &str) -> serde_json::Value {
        serde_json::json!({ "type": "user", "message": { "role": "user", "content": text }, "uuid": "u" })
    }

    fn assistant_with_usage(at: &str, input: u64, cache_read: u64) -> serde_json::Value {
        assistant_with_cache(at, input, cache_read, 0, 0)
    }

    /// Réponse dont l'écriture en cache est détaillée (`written_5m`, `written_1h` jetons).
    fn assistant_with_cache(at: &str, input: u64, cache_read: u64, written_5m: u64, written_1h: u64) -> serde_json::Value {
        serde_json::json!({ "type": "assistant", "timestamp": at, "uuid": "a", "message": {
            "id": "m1", "model": "claude-opus-5-5", "role": "assistant",
            "content": [{ "type": "text", "text": "ok" }],
            "usage": { "input_tokens": input, "cache_creation_input_tokens": written_5m + written_1h, "cache_read_input_tokens": cache_read, "output_tokens": 10,
                "cache_creation": { "ephemeral_5m_input_tokens": written_5m, "ephemeral_1h_input_tokens": written_1h } } } })
    }

    fn skill_call(skill: &str) -> serde_json::Value {
        serde_json::json!({ "type": "assistant", "uuid": "t", "message": { "role": "assistant",
            "content": [{ "type": "tool_use", "id": "t1", "name": "Skill", "input": { "skill": skill } }] } })
    }

    #[test]
    fn skips_conversations_where_the_user_typed_a_command() {
        let builtins: HashSet<String> = crate::commands_list::builtins().into_iter().map(|e| e.name).collect();
        let command = |name: &str| user(&format!("<command-name>/{name}</command-name><command-args></command-args>"));
        assert!(used_command(&entries(&[command("release")]).0, &builtins));
        assert!(!used_command(&entries(&[command("model")]).0, &builtins));
        assert!(!used_command(&entries(&[user("corrige le menu")]).0, &builtins));
        // Un skill lancé par l'agent de lui-même ne fait pas sauter l'analyse.
        assert!(!used_command(&entries(&[user("fais la release"), skill_call("release")]).0, &builtins));
    }

    #[test]
    fn lists_skills_used_by_the_agent() {
        let e = entries(&[skill_call("grilling"), user("ok"), skill_call("tdd"), skill_call("grilling")]).0;
        assert_eq!(skills_used_by_agent(&e), ["grilling", "tdd"]);
        assert!(skills_used_by_agent(&entries(&[user("x")]).0).is_empty());
        let text = analysis_prompt(&[], &["grilling".into()], &Store::default());
        assert!(text.contains("Skills que tu as lancés pendant cette conversation : grilling."));
        assert!(!analysis_prompt(&[], &[], &Store::default()).contains("Skills que tu as lancés"));
    }

    #[test]
    fn skips_large_conversations_whose_cache_expired() {
        let at = "2026-12-01T10:00:00.000Z";
        let t0 = crate::messages::iso_ms(at).unwrap();
        let meta = |input, cache_read| entries(&[assistant_with_usage(at, input, cache_read)]).1;
        let (small, large) = (meta(500, 10_000), meta(1_000, 90_000));
        assert_eq!(large.usage_at, Some(t0));
        // Récente et grosse : analysée.
        assert!(!cache_expired_on_large(&large, t0 + 60_000));
        // Ancienne et petite : analysée.
        assert!(!cache_expired_on_large(&small, t0 + 10 * 60_000));
        // Ancienne et grosse : sautée.
        assert!(cache_expired_on_large(&large, t0 + 10 * 60_000));
        // Sans usage : analysée.
        assert!(!cache_expired_on_large(&entries(&[user("x")]).1, t0 + 10 * 60_000));
    }

    #[test]
    fn cache_ttl_is_read_from_the_transcript() {
        let at = "2026-12-01T10:00:00.000Z";
        let t0 = crate::messages::iso_ms(at).unwrap();
        // Cache d'une heure : encore chaud après 10 minutes, expiré après 61.
        let one_hour = entries(&[assistant_with_cache(at, 1_000, 90_000, 0, 2_000)]).1;
        assert_eq!(cache_ttl_ms(&one_hour), CACHE_TTL_1H_MS);
        assert!(!cache_expired_on_large(&one_hour, t0 + 10 * 60_000));
        assert!(cache_expired_on_large(&one_hour, t0 + 61 * 60_000));
        // Cache de 5 minutes, ou inconnu : 5 minutes.
        let five = entries(&[assistant_with_cache(at, 1_000, 90_000, 2_000, 0)]).1;
        assert_eq!(cache_ttl_ms(&five), CACHE_TTL_5M_MS);
        assert_eq!(cache_ttl_ms(&entries(&[assistant_with_usage(at, 1_000, 90_000)]).1), CACHE_TTL_5M_MS);
        // Dernière réponse servie par le cache sans rien écrire : la durée relevée avant reste.
        let later = entries(&[assistant_with_cache(at, 1_000, 90_000, 0, 2_000), assistant_with_usage(at, 1_000, 92_000)]).1;
        assert_eq!(cache_ttl_ms(&later), CACHE_TTL_1H_MS);
    }

    #[test]
    fn should_analyse_reads_the_transcript() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.jsonl");
        let builtins = HashSet::new();
        let line = assistant_with_usage("2026-12-01T10:00:00.000Z", 1_000, 90_000).to_string();
        fs::write(&path, format!("{}\n{line}\n", user("fais x"))).unwrap();
        let t0 = crate::messages::iso_ms("2026-12-01T10:00:00.000Z").unwrap();
        assert!(should_analyse(&path, &builtins, t0));
        assert!(!should_analyse(&path, &builtins, t0 + 10 * 60_000));
    }

    #[test]
    fn records_new_and_existing() {
        let mut s = Store::default();
        assert_eq!(rec(&mut s, new("a"), "C:\\p", "s1", 10), Some("p1".into()));
        assert_eq!(rec(&mut s, new("b"), "C:\\p", "s2", 20), Some("p2".into()));
        assert_eq!(rec(&mut s, existing("p1"), "C:\\q", "s3", 30), Some("p1".into()));
        assert_eq!(s.proposals[0].occurrences.len(), 2);
        // Même conversation terminée deux fois : une occurrence.
        rec(&mut s, existing("p1"), "C:\\q", "s3", 40);
        assert_eq!(s.proposals[0].occurrences.len(), 2);
        // Inconnue, aucun : rien.
        assert_eq!(rec(&mut s, existing("p9"), "C:\\p", "s4", 50), None);
        assert_eq!(rec(&mut s, Verdict::None, "C:\\p", "s4", 50), None);
        // Refusée ou créée : non comptée.
        s.proposals[1].status = Status::Refused;
        assert_eq!(rec(&mut s, existing("p2"), "C:\\p", "s5", 60), None);
        assert_eq!(s.proposals[1].occurrences.len(), 1);
        // Identifiant suivant après le plus grand.
        s.proposals.remove(0);
        assert_eq!(rec(&mut s, new("c"), "C:\\p", "s6", 70), Some("p3".into()));
    }

    #[test]
    fn purges_old_occurrences() {
        let now = 30 * DAY_MS;
        let mut s = Store::default();
        rec(&mut s, new("vieille"), "p", "s1", now - 8 * DAY_MS);
        rec(&mut s, new("mixte"), "p", "s2", now - 8 * DAY_MS);
        rec(&mut s, existing("p2"), "p", "s3", now - DAY_MS);
        rec(&mut s, new("refusée"), "p", "s4", now - 9 * DAY_MS);
        s.proposals[2].status = Status::Refused;
        purge(&mut s, now, 7);
        let ids: Vec<_> = s.proposals.iter().map(|p| (p.id.as_str(), p.occurrences.len())).collect();
        assert_eq!(ids, vec![("p2", 1), ("p3", 0)]);
    }

    #[test]
    fn reminder_due_needs_threshold_and_old_review() {
        let now = 100 * DAY_MS;
        let mut s = Store::default();
        rec(&mut s, new("a"), "p", "s1", now - DAY_MS);
        rec(&mut s, existing("p1"), "p", "s2", now - DAY_MS);
        assert!(!reminder_due(&s, now, &settings()));
        rec(&mut s, existing("p1"), "p", "s3", now);
        assert!(reminder_due(&s, now, &settings()));
        s.last_review = Some(now - 2 * DAY_MS);
        assert!(!reminder_due(&s, now, &settings()));
        s.last_review = Some(now - 7 * DAY_MS);
        assert!(reminder_due(&s, now, &settings()));
        // Occurrences hors fenêtre : pas comptées.
        assert!(!reminder_due(&s, now + 8 * DAY_MS, &settings()));
        s.proposals[0].status = Status::Refused;
        assert!(!reminder_due(&s, now, &settings()));
    }

    #[test]
    fn scope_is_project_only_when_all_occurrences_share_it() {
        let mut s = Store::default();
        rec(&mut s, new("a"), "C:\\Proj", "s1", 1);
        rec(&mut s, existing("p1"), "c:/proj/", "s2", 2);
        assert_eq!(proposed_scope(&s.proposals[0]), Some("C:\\Proj".into()));
        rec(&mut s, existing("p1"), "C:\\Autre", "s3", 3);
        assert_eq!(proposed_scope(&s.proposals[0]), None);
    }

    #[test]
    fn worktree_counts_as_parent_project() {
        assert_eq!(project_of("C:\\Proj\\.claude\\worktrees\\wt1"), "C:\\Proj");
        assert_eq!(project_of("C:\\Proj"), "C:\\Proj");
    }

    #[test]
    fn listing_sorts_by_count() {
        let now = 10 * DAY_MS;
        let mut s = Store::default();
        rec(&mut s, new("a"), "p", "s1", now);
        rec(&mut s, new("b"), "p", "s2", now);
        rec(&mut s, existing("p2"), "q", "s3", now);
        let l = listing(&s, now, &settings());
        assert_eq!(l.proposals.iter().map(|p| (p.proposal.id.as_str(), p.count)).collect::<Vec<_>>(), vec![("p2", 2), ("p1", 1)]);
        assert_eq!(l.proposals[0].project_scope, None);
        assert_eq!(l.proposals[1].project_scope.as_deref(), Some("p"));
        assert!(!l.due);
    }

    #[test]
    fn prompt_lists_skills_and_proposals() {
        let mut s = Store::default();
        rec(&mut s, new("release"), "p", "s1", 1);
        let text = analysis_prompt(&["mon-skill".into()], &[], &s);
        assert!(text.starts_with(MARKER));
        assert!(text.contains("mon-skill"));
        assert!(text.contains("- p1 : release — d"));
        // Demande couverte par un skill existant : « aucun », pas « existant » avec son nom.
        assert!(text.contains("Si un skill ou une commande déjà disponible couvre ma demande, réponds {\"verdict\":\"aucun\"}."));
        assert!(text.contains("jamais le nom d'un skill"));
        // Réponse par défaut, contre-exemples, confiance, une seule demande.
        assert!(text.contains("Dans le doute, réponds {\"verdict\":\"aucun\"} : la plupart des conversations ne justifient pas un skill."));
        assert!(text.contains("- corriger un bug précis ;"));
        assert!(text.contains("- expliquer du code ou répondre à une question ;"));
        assert!(text.contains("- une tâche liée à ce seul changement, qui ne se refera pas telle quelle ;"));
        assert!(text.contains("\"confiance\":<1 à 5>"));
        assert!(text.contains("retiens seulement celle qui se prête le mieux à un skill"));
        let msg = creation_message(&s.proposals[0], true);
        assert!(msg.starts_with("/skill-creator "));
        assert!(msg.contains(".claude/skills/"));
    }

    #[test]
    fn store_saves_only_on_change() {
        let dir = tempfile::tempdir().unwrap();
        let st = SkillStore::load(dir.path());
        st.update(|_| ()).unwrap();
        assert!(!dir.path().join("skill-proposals.json").exists());
        st.update(|s| rec(s, new("a"), "p", "s1", 1)).unwrap();
        assert_eq!(SkillStore::load(dir.path()).get().proposals.len(), 1);
    }
}

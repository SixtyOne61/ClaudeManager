//! Lecture d'une conversation pour l'afficher (interface de conversation, ticket 05), en
//! LECTURE SEULE.
//!
//! Le `.jsonl` est lu par morceaux : l'interface garde la position atteinte (`offset`, en
//! octets, et `line`, numéro de la prochaine ligne) et ne redemande que la suite quand le
//! fichier change. Une ligne pas encore terminée (écriture en cours) est laissée pour la
//! prochaine lecture. À la première lecture d'un gros fichier, seule la fin est lue
//! ([`INITIAL_TAIL_BYTES`]) : les fichiers peuvent dépasser 10 Mo.
//!
//! Le format des lignes est interne à Claude Code et peut changer : lecture tolérante. Une
//! ligne illisible ou d'un type inconnu est ignorée (elle reste visible dans le terminal).
//! Les numéros de ligne sont ceux de la recherche globale (`search.rs`) : numéro de la
//! ligne physique dans le fichier, en partant de 0.

use crate::sessions::{remove_section, tag_content, NOISE_SECTIONS};
use serde::Serialize;
use serde_json::Value;
use std::fs::File;
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// Première lecture d'un gros fichier : seuls ces derniers octets sont affichés.
pub const INITIAL_TAIL_BYTES: u64 = 4 * 1024 * 1024;
/// Longueur maximale (en caractères) d'un texte envoyé à l'interface : résultat d'outil,
/// contenu d'un fichier écrit… Au-delà, il est tronqué (le terminal garde tout).
const MAX_TEXT_CHARS: usize = 20_000;
/// Aperçu d'un résultat d'outil envoyé à la première lecture (caractères) : le texte complet
/// n'est demandé qu'au dépliage ([`read_tool_result`]).
pub const RESULT_PREVIEW_CHARS: usize = 300;
/// Nombre maximal de lignes d'une différence de code.
const MAX_DIFF_LINES: usize = 600;
/// Au-delà de ce produit (lignes avant × lignes après), pas de calcul fin de la différence :
/// toutes les anciennes lignes retirées, puis toutes les nouvelles ajoutées.
const MAX_DIFF_CELLS: usize = 250_000;

/// Une ligne d'une différence de code.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
pub struct DiffLine {
    /// `" "` (inchangée), `"-"` (retirée), `"+"` (ajoutée), `"~"` (séparation entre deux modifications).
    pub op: &'static str,
    pub text: String,
}

/// Une tâche d'une liste `TodoWrite` (liste de tâches épinglée en haut de la conversation).
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Todo {
    pub content: String,
    /// `pending`, `in_progress` ou `completed` (repris tel quel : lecture tolérante).
    pub status: String,
    /// Forme « en cours » du texte (« Lancement des tests »), si Claude Code la donne.
    pub active_form: Option<String>,
}

/// Un élément affiché de la conversation.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Entry {
    /// Message de l'utilisateur (texte nettoyé des sections ajoutées par Claude Code).
    User {
        line: u32,
        uuid: Option<String>,
        text: String,
        /// Commande `/…` (le texte est alors « /commande arguments »).
        command: bool,
    },
    /// Texte de l'agent, en Markdown.
    Assistant { line: u32, uuid: Option<String>, text: String },
    /// Raisonnement de l'agent (bloc `thinking`), seulement quand son texte est écrit : selon
    /// la version de Claude Code, il est vide (seule la signature est gardée).
    Thinking {
        line: u32,
        uuid: Option<String>,
        text: String,
        /// Tronqué ([`MAX_TEXT_CHARS`]).
        truncated: bool,
    },
    /// Action de l'agent (appel d'outil).
    Tool {
        line: u32,
        uuid: Option<String>,
        /// Identifiant de l'appel, repris par son résultat.
        id: String,
        name: String,
        /// Résumé : commande lancée, fichier lu ou modifié, motif cherché…
        title: String,
        /// Précision facultative (description de la commande…).
        detail: Option<String>,
        /// Fichier modifié (Edit, MultiEdit, Write).
        path: Option<String>,
        /// Différence de code calculée à partir de l'appel (Edit, MultiEdit, Write).
        diff: Option<Vec<DiffLine>>,
        /// La différence a été coupée.
        diff_truncated: bool,
        /// Liste complète d'un appel `TodoWrite` (absente pour les autres outils).
        #[serde(skip_serializing_if = "Option::is_none")]
        todos: Option<Vec<Todo>>,
    },
    /// Résultat d'un appel d'outil (rattaché à l'appel par `tool_use_id`).
    ToolResult {
        line: u32,
        tool_use_id: String,
        /// Texte complet (tronqué à [`MAX_TEXT_CHARS`]) ; pour l'interface, seulement son
        /// aperçu ([`preview_tool_results`], `partial`).
        text: String,
        is_error: bool,
        /// Le texte a été tronqué ([`MAX_TEXT_CHARS`]).
        truncated: bool,
        /// Longueur du texte complet, en caractères (avant toute coupe).
        size: usize,
        /// Position (octets) de la ligne dans le `.jsonl`, pour la relire ([`read_tool_result`]).
        offset: u64,
        /// `text` n'est que l'aperçu ([`RESULT_PREVIEW_CHARS`]) : le reste est à demander.
        partial: bool,
    },
    /// Remarque discrète : interruption, sortie d'une commande `/…`, conversation compactée.
    /// `code` : notice produite par l'app (« compacted », « interrupted »), que l'interface
    /// affiche dans sa langue ; `text` garde le texte français (repli, recherche).
    Notice {
        line: u32,
        uuid: Option<String>,
        text: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<String>,
    },
    /// Message entre conversations (voir messages.rs) : envoyé par l'agent (`SendMessage`) ou
    /// reçu d'une autre conversation (`<cross-session-message>`), au lieu d'un appel d'outil
    /// ou d'un message de l'utilisateur.
    Message {
        line: u32,
        uuid: Option<String>,
        /// Identifiant de l'appel `SendMessage` (envoi), repris par son résultat.
        id: Option<String>,
        sent: bool,
        /// Destinataire (envoi) ou expéditeur (réception) : nom de messagerie ou `local_<uuid>`.
        peer: String,
        /// Nom affiché de l'expéditeur (réception, `from-name`).
        peer_name: Option<String>,
        summary: Option<String>,
        text: String,
        /// Tronqué ([`MAX_TEXT_CHARS`]).
        truncated: bool,
        timestamp: Option<String>,
    },
}

/// Morceau de conversation lu à partir d'une position.
#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Chunk {
    /// Le fichier existe (une nouvelle conversation n'en a pas avant son premier message).
    pub exists: bool,
    /// Le fichier a été relu depuis le début (plus court que la position demandée) :
    /// l'interface remplace ce qu'elle avait au lieu d'ajouter.
    pub reset: bool,
    /// Le début du fichier n'a pas été lu (gros fichier) : seule la fin est affichée.
    pub head_skipped: bool,
    pub entries: Vec<Entry>,
    /// Position à redemander la prochaine fois (début de la première ligne non lue).
    pub offset: u64,
    /// Numéro de la ligne qui commence à `offset`.
    pub line: u32,
    /// Modèle, mode de permission et consommation relevés dans la partie lue.
    pub meta: Meta,
}

/// Consommation de jetons d'une réponse de l'agent (`message.usage`).
#[derive(Serialize, Debug, Default, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    pub input_tokens: u64,
    pub cache_creation_input_tokens: u64,
    pub cache_read_input_tokens: u64,
    pub output_tokens: u64,
}

/// Modèle annoncé par Claude Code (ligne `attachment` de type `model`).
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelIdentity {
    /// Identifiant, avec `[1m]` pour la variante à 1 M de contexte (« claude-opus-5[1m] »).
    pub id: String,
    /// Nom lisible (« Opus 5.5 »), s'il est donné.
    pub name: Option<String>,
}

/// Modèle choisi par `/model` (« Set model to `Sonnet 5.5` and saved… »).
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ModelSwitch {
    /// Nom lisible (« Sonnet 5.5 », « Opus 5.5 (1M context) »).
    pub name: String,
    /// Ligne où le changement a été écrit.
    pub line: u32,
}

/// Nom du modèle dans la sortie de `/model` : « Set model to `Sonnet 5.5` and saved as… ».
fn model_switch_name(stdout: &str) -> Option<String> {
    let text = strip_ansi(stdout);
    let rest = text.trim().strip_prefix("Set model to")?.trim_start();
    let name = match rest.strip_prefix('`') {
        Some(r) => r.split('`').next()?,
        None => rest.split(" and ").next()?,
    };
    let name = name.trim();
    (!name.is_empty()).then(|| name.to_string())
}

/// Jetons produits par une réponse, repérée par l'identifiant du message : une même réponse
/// est écrite sur plusieurs lignes (une par bloc) qui répètent la même consommation.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OutputTokens {
    pub id: String,
    pub tokens: u64,
}

/// Informations du pied de conversation : dernières valeurs vues dans la partie lue (absentes
/// si la partie lue n'en contient pas : l'interface garde alors les précédentes).
#[derive(Serialize, Debug, Default, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Meta {
    /// Modèle de la dernière réponse (`message.model`).
    pub model: Option<String>,
    /// Dernier modèle annoncé (`attachment` de type `model`).
    pub model_identity: Option<ModelIdentity>,
    /// Ligne de la dernière réponse ou annonce de modèle (pour savoir si un changement de
    /// modèle `model_switch` est plus récent).
    pub model_line: Option<u32>,
    /// Dernier changement de modèle par `/model` (sortie « Set model to … »), écrit tout de
    /// suite, alors que la réponse et l'annonce du nouveau modèle n'arrivent qu'au message suivant.
    pub model_switch: Option<ModelSwitch>,
    /// Dernier mode de permission enregistré (`permissionMode`).
    pub permission_mode: Option<String>,
    /// Ligne où ce mode a été enregistré.
    pub permission_mode_line: Option<u32>,
    /// Consommation de la dernière réponse.
    pub usage: Option<Usage>,
    /// Horodatage de cette dernière réponse (ms depuis l'époque Unix), s'il est lisible.
    /// Sert à l'analyse de fin de conversation (cache de prompt expiré, voir skills.rs) et au
    /// compte à rebours du cache dans le pied de conversation.
    pub usage_at: Option<u64>,
    /// Durée de vie du cache de prompt, d'après la dernière écriture en cache lue
    /// (`usage.cache_creation`) : `Some(true)` une heure, `Some(false)` 5 minutes, `None` si
    /// aucune réponse lue n'en a écrit. Sert à l'analyse de fin de conversation (skills.rs).
    #[serde(skip)]
    pub cache_1h: Option<bool>,
    /// Même information pour l'interface, en millisecondes ([`cache_ttl_ms`]) : absente si la
    /// partie lue n'a rien écrit en cache (l'interface garde alors la valeur précédente).
    pub cache_ttl_ms: Option<u64>,
    /// Jetons produits par chaque réponse lue (une entrée par message).
    pub outputs: Vec<OutputTokens>,
}

/// Durées de vie du cache de prompt : au-delà, la conversation est relue sans cache. Claude
/// Code écrit selon les cas un cache de 5 minutes ou d'une heure (lu dans le `.jsonl`).
pub const CACHE_TTL_5M_MS: u64 = 5 * 60 * 1000;
pub const CACHE_TTL_1H_MS: u64 = 60 * 60 * 1000;

/// Durée de vie du cache de prompt de la conversation : une heure si Claude Code l'écrit
/// ainsi (`ephemeral_1h_input_tokens`), sinon 5 minutes (aussi quand on ne sait pas).
pub fn cache_ttl_ms(meta: &Meta) -> u64 {
    if meta.cache_1h == Some(true) {
        CACHE_TTL_1H_MS
    } else {
        CACHE_TTL_5M_MS
    }
}

/// Fenêtre de contexte (jetons) d'un modèle quand la ligne d'état ne l'a pas encore donnée :
/// mêmes règles que `contextWindow` dans src/models.ts (1 M pour `[1m]`, Fable / Mythos, Opus
/// et Sonnet à partir de 4.6, Haiku à partir de 5 ; 200 k pour les plus anciens ; inconnue sinon).
pub fn context_window(id: &str) -> Option<u64> {
    if id.to_ascii_lowercase().ends_with("[1m]") {
        return Some(1_000_000);
    }
    let rest = id.strip_prefix("claude-")?;
    let mut parts = rest.split('-');
    let family = parts.next()?.to_ascii_lowercase();
    let major: u32 = parts.next()?.parse().ok()?;
    // Mineure sur 1 ou 2 chiffres ; une date (8 chiffres) n'en est pas une.
    let minor = parts.next().filter(|p| p.len() <= 2).and_then(|p| p.parse::<u32>().ok()).unwrap_or(0);
    let version = major * 10 + minor;
    let (one_m_from, two_hundred_k_from) = match family.as_str() {
        "fable" | "mythos" => return Some(1_000_000),
        "opus" | "sonnet" => (46, 40),
        "haiku" => (50, 40),
        _ => return None,
    };
    if version >= one_m_from {
        Some(1_000_000)
    } else {
        (version >= two_hundred_k_from).then_some(200_000)
    }
}

/// Fenêtre de contexte du modèle de la dernière réponse (l'annonce `[1m]` prime si elle
/// porte sur ce modèle), voir [`context_window`].
pub fn meta_context_window(meta: &Meta) -> Option<u64> {
    let ident = meta.model_identity.as_ref().map(|i| i.id.as_str());
    let same = ident.is_some_and(|i| meta.model.as_deref().is_none_or(|m| i.trim_end_matches("[1m]") == m));
    if same { ident.and_then(context_window) } else { meta.model.as_deref().and_then(context_window) }
}

/// Trouve le fichier d'une conversation : d'abord dans le dossier du répertoire de travail
/// (`cwd` encodé comme le fait Claude Code), sinon dans n'importe quel dossier projet.
pub fn locate(root: &Path, session_id: &str, cwd: Option<&str>) -> Option<PathBuf> {
    let name = format!("{session_id}.jsonl");
    if let Some(cwd) = cwd {
        let p = root.join(crate::sessions::encode_project_path(cwd)).join(&name);
        if p.is_file() {
            return Some(p);
        }
    }
    std::fs::read_dir(root)
        .ok()?
        .flatten()
        .map(|e| e.path().join(&name))
        .find(|p| p.is_file())
}

/// Lit la conversation à partir de `offset` (numéro de ligne `line`). Ne plante jamais :
/// une erreur de lecture arrête simplement le morceau.
pub fn read_chunk(path: &Path, offset: u64, line: u32) -> Chunk {
    read_from(path, offset, line, true)
}

/// Toute la conversation, depuis la première ligne, même pour un gros fichier (export
/// Markdown, voir export.rs). Résultats d'outils complets (tronqués à [`MAX_TEXT_CHARS`]).
pub fn read_all(path: &Path) -> Chunk {
    read_from(path, 0, 0, false)
}

/// Lecture à partir de `offset` ; `tail` : à la première lecture d'un gros fichier, seule la
/// fin ([`INITIAL_TAIL_BYTES`]).
fn read_from(path: &Path, offset: u64, line: u32, tail: bool) -> Chunk {
    let Ok(mut file) = File::open(path) else { return Chunk::default() };
    let len = file.metadata().map(|m| m.len()).unwrap_or(0);
    let mut chunk = Chunk { exists: true, ..Default::default() };
    let (mut pos, mut line_no) = (offset, line);
    if offset > len {
        // Fichier réécrit ou remplacé : on repart du début.
        chunk.reset = true;
        (pos, line_no) = (0, 0);
    }
    if tail && pos == 0 && len > INITIAL_TAIL_BYTES {
        // Gros fichier : seulement la fin, en comptant les lignes sautées pour garder les
        // mêmes numéros que la recherche.
        let start = len - INITIAL_TAIL_BYTES;
        let Some((skip_to, skipped_lines)) = line_start_after(&mut file, start) else { return chunk };
        (pos, line_no) = (skip_to, skipped_lines);
        chunk.head_skipped = true;
    }
    if file.seek(SeekFrom::Start(pos)).is_err() {
        return chunk;
    }
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let mut buf: Vec<u8> = Vec::new();
    loop {
        buf.clear();
        let n = match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        if buf.last() != Some(&b'\n') {
            break; // Ligne en cours d'écriture : relue la prochaine fois.
        }
        if let Ok(text) = std::str::from_utf8(&buf) {
            let first = chunk.entries.len();
            parse_line_meta(text, line_no, &mut chunk.entries, &mut chunk.meta);
            set_result_offsets(&mut chunk.entries[first..], pos);
        }
        pos += n as u64;
        line_no += 1;
    }
    chunk.offset = pos;
    chunk.line = line_no;
    chunk
}

/// Position de leur ligne pour les résultats d'outils qui viennent d'être lus.
fn set_result_offsets(entries: &mut [Entry], pos: u64) {
    for e in entries {
        if let Entry::ToolResult { offset, .. } = e {
            *offset = pos;
        }
    }
}

/// Pour l'interface : les résultats d'outils ne gardent que leur aperçu
/// ([`RESULT_PREVIEW_CHARS`]) ; le texte complet est demandé au dépliage.
pub fn preview_tool_results(entries: &mut [Entry]) {
    for e in entries {
        if let Entry::ToolResult { text, partial, .. } = e {
            if let Some((i, _)) = text.char_indices().nth(RESULT_PREVIEW_CHARS) {
                text.truncate(i);
                *partial = true;
            }
        }
    }
}

/// Texte complet (tronqué à [`MAX_TEXT_CHARS`]) du résultat `tool_use_id`, relu à sa ligne :
/// à la position `offset` si elle y commence toujours, sinon en comptant les lignes jusqu'à
/// `line` (fichier réécrit). None : résultat introuvable.
pub fn read_tool_result(path: &Path, offset: u64, line: u32, tool_use_id: &str) -> Option<String> {
    let mut file = File::open(path).ok()?;
    let find = |text: &str| {
        let mut out = Vec::new();
        parse_line_meta(text, line, &mut out, &mut Meta::default());
        out.into_iter().find_map(|e| match e {
            Entry::ToolResult { tool_use_id: id, text, .. } if id == tool_use_id => Some(text),
            _ => None,
        })
    };
    let read_line = |reader: &mut BufReader<File>| {
        let mut buf = Vec::new();
        reader.read_until(b'\n', &mut buf).ok()?;
        String::from_utf8(buf).ok()
    };
    if file.seek(SeekFrom::Start(offset)).is_ok() {
        let mut reader = BufReader::new(file);
        if let Some(found) = read_line(&mut reader).as_deref().and_then(find) {
            return Some(found);
        }
        file = reader.into_inner();
    }
    file.seek(SeekFrom::Start(0)).ok()?;
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let mut skip = Vec::new();
    for _ in 0..line {
        skip.clear();
        if reader.read_until(b'\n', &mut skip).ok()? == 0 {
            return None;
        }
    }
    read_line(&mut reader).as_deref().and_then(find)
}

/// Entrées du début de la conversation, jusqu'à environ `max_bytes` lus : utile quand
/// [`read_chunk`] n'a lu que la fin d'un gros fichier (`head_skipped`). Les numéros de ligne
/// sont les mêmes que ceux de `read_chunk`.
pub fn read_head(path: &Path, max_bytes: u64) -> Vec<Entry> {
    let Ok(file) = File::open(path) else { return Vec::new() };
    let mut reader = BufReader::with_capacity(256 * 1024, file);
    let (mut entries, mut meta) = (Vec::new(), Meta::default());
    let (mut read, mut line_no, mut buf) = (0u64, 0u32, Vec::new());
    while read < max_bytes {
        buf.clear();
        let n = match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => n,
        };
        if buf.last() != Some(&b'\n') {
            break;
        }
        if let Ok(text) = std::str::from_utf8(&buf) {
            parse_line_meta(text, line_no, &mut entries, &mut meta);
        }
        read += n as u64;
        line_no += 1;
    }
    entries
}

/// Compte les lignes avant `start` et renvoie la position du début de la première ligne
/// complète à partir de `start`, avec son numéro.
fn line_start_after(file: &mut File, start: u64) -> Option<(u64, u32)> {
    file.seek(SeekFrom::Start(0)).ok()?;
    let mut counted: u32 = 0;
    let mut remaining = start;
    let mut block = vec![0u8; 1024 * 1024];
    let mut last = b'\n';
    while remaining > 0 {
        let want = remaining.min(block.len() as u64) as usize;
        let got = file.read(&mut block[..want]).ok()?;
        if got == 0 {
            return None;
        }
        counted += block[..got].iter().filter(|&&b| b == b'\n').count() as u32;
        last = block[got - 1];
        remaining -= got as u64;
    }
    if last == b'\n' {
        return Some((start, counted));
    }
    // On est au milieu d'une ligne : on va jusqu'à sa fin.
    let mut reader = BufReader::new(&mut *file);
    let mut rest = Vec::new();
    let n = reader.read_until(b'\n', &mut rest).ok()?;
    Some((start + n as u64, counted + 1))
}

// ---------------------------------------------------------------------------
// Décodage d'une ligne
// ---------------------------------------------------------------------------

fn str_at<'a>(v: &'a Value, key: &str) -> Option<&'a str> {
    v.get(key).and_then(Value::as_str)
}

/// Ajoute à `out` les éléments affichables d'une ligne `.jsonl`. Ligne illisible, type
/// inconnu, sous-agent, ligne technique : rien n'est ajouté. (Utilisée par les tests.)
#[cfg(test)]
pub fn parse_line(text: &str, line: u32, out: &mut Vec<Entry>) {
    parse_line_meta(text, line, out, &mut Meta::default());
}

/// Comme [`parse_line`], et relève en plus dans `meta` le modèle, le mode de permission et
/// la consommation de jetons.
pub fn parse_line_meta(text: &str, line: u32, out: &mut Vec<Entry>, meta: &mut Meta) {
    parse_line_with(text, line, out, meta, false);
}

/// Ligne du fil d'un sous-agent (voir subagents.rs) : comme [`parse_line_meta`], mais les
/// lignes `isSidechain` sont lues au lieu d'être ignorées.
pub fn parse_sidechain_line(text: &str, line: u32, out: &mut Vec<Entry>) {
    parse_line_with(text, line, out, &mut Meta::default(), true);
}

fn parse_line_with(text: &str, line: u32, out: &mut Vec<Entry>, meta: &mut Meta, sidechain: bool) {
    let text = text.trim();
    if text.is_empty() {
        return;
    }
    // Repérage rapide avant décodage : lignes de message, ou lignes portant le modèle / le mode.
    let message = text.contains("\"user\"") || text.contains("\"assistant\"");
    let info = text.contains("\"permissionMode\"") || text.contains("\"identity\"");
    if !message && !info {
        return;
    }
    let Ok(v) = serde_json::from_str::<Value>(text) else { return };
    let flag = |k: &str| v.get(k).and_then(Value::as_bool) == Some(true);
    if flag("isSidechain") && !sidechain {
        return;
    }
    read_meta(&v, line, meta);
    let uuid = str_at(&v, "uuid").map(str::to_string);
    let timestamp = str_at(&v, "timestamp").map(str::to_string);
    let Some(content) = v.pointer("/message/content") else { return };
    match str_at(&v, "type") {
        Some("user") => {
            // Message reçu d'une autre conversation (écrit comme message technique `isMeta`).
            let received = crate::messages::received_in(&v);
            if !received.is_empty() {
                for r in received {
                    let (text, truncated) = truncate(&r.text);
                    out.push(Entry::Message {
                        line,
                        uuid: uuid.clone(),
                        id: None,
                        sent: false,
                        peer: r.from,
                        peer_name: r.from_name,
                        summary: None,
                        text,
                        truncated,
                        timestamp: timestamp.clone(),
                    });
                }
                return;
            }
            if flag("isCompactSummary") {
                out.push(Entry::Notice { line, uuid, text: "Conversation compactée".into(), code: Some("compacted".into()) });
                return;
            }
            if flag("isMeta") {
                return;
            }
            parse_user(content, line, uuid, out);
        }
        Some("assistant") => parse_assistant(content, line, uuid, timestamp, out),
        _ => {}
    }
}

/// Modèle, mode de permission et consommation d'une ligne (sous-agents exclus en amont).
///
/// - `permissionMode` : sur les messages de l'utilisateur (mode au moment de l'envoi) et sur
///   les lignes `{"type":"permission-mode"}` (écrites avec l'état de la session) ;
/// - `message.model` et `message.usage` : sur les réponses de l'agent (`<synthetic>` : message
///   d'erreur fabriqué par Claude Code, ignoré) ;
/// - `attachment` de type `model` : modèle annoncé, avec son nom lisible.
fn read_meta(v: &Value, line: u32, meta: &mut Meta) {
    match str_at(v, "type") {
        Some("user") | Some("permission-mode") => {
            if let Some(mode) = str_at(v, "permissionMode").filter(|m| !m.is_empty()) {
                meta.permission_mode = Some(mode.to_string());
                meta.permission_mode_line = Some(line);
            }
            let content = v.pointer("/message/content").and_then(Value::as_str);
            if let Some(name) = content.and_then(|c| tag_content(c, "local-command-stdout")).and_then(model_switch_name) {
                meta.model_switch = Some(ModelSwitch { name, line });
            }
        }
        Some("assistant") => {
            let Some(msg) = v.get("message") else { return };
            let Some(model) = str_at(msg, "model").filter(|m| !m.is_empty() && !m.starts_with('<')) else { return };
            meta.model = Some(model.to_string());
            meta.model_line = Some(line);
            let Some(u) = msg.get("usage") else { return };
            let n = |k: &str| u.get(k).and_then(Value::as_u64).unwrap_or(0);
            let usage = Usage {
                input_tokens: n("input_tokens"),
                cache_creation_input_tokens: n("cache_creation_input_tokens"),
                cache_read_input_tokens: n("cache_read_input_tokens"),
                output_tokens: n("output_tokens"),
            };
            if let Some(id) = str_at(msg, "id") {
                // Les lignes d'une même réponse se suivent : seule la dernière entrée est à voir.
                match meta.outputs.last_mut() {
                    Some(o) if o.id == id => o.tokens = usage.output_tokens,
                    _ => meta.outputs.push(OutputTokens { id: id.to_string(), tokens: usage.output_tokens }),
                }
            }
            meta.usage = Some(usage);
            meta.usage_at = str_at(v, "timestamp").and_then(crate::messages::iso_ms);
            // Une réponse servie entièrement par le cache n'écrit rien : on garde la durée de vie
            // relevée plus tôt.
            let written = |k: &str| u.get("cache_creation").and_then(|c| c.get(k)).and_then(Value::as_u64).unwrap_or(0);
            if written("ephemeral_1h_input_tokens") > 0 {
                meta.cache_1h = Some(true);
            } else if written("ephemeral_5m_input_tokens") > 0 {
                meta.cache_1h = Some(false);
            }
            if meta.cache_1h.is_some() {
                meta.cache_ttl_ms = Some(cache_ttl_ms(meta));
            }
        }
        Some("attachment") => {
            let Some(a) = v.get("attachment").filter(|a| str_at(a, "type") == Some("model")) else { return };
            let Some(id) = a.pointer("/identity/modelId").and_then(Value::as_str).filter(|m| !m.is_empty()) else { return };
            let name = a.pointer("/identity/marketingName").and_then(Value::as_str).map(str::to_string);
            meta.model_identity = Some(ModelIdentity { id: id.to_string(), name });
            meta.model_line = Some(line);
        }
        _ => {}
    }
}

fn parse_user(content: &Value, line: u32, uuid: Option<String>, out: &mut Vec<Entry>) {
    let mut texts: Vec<&str> = Vec::new();
    match content {
        Value::String(s) => texts.push(s),
        Value::Array(blocks) => {
            for b in blocks {
                match str_at(b, "type") {
                    Some("text") => texts.extend(str_at(b, "text")),
                    Some("tool_result") => {
                        let full = result_text(b.get("content"));
                        let size = full.chars().count();
                        let (text, truncated) = truncate(&full);
                        out.push(Entry::ToolResult {
                            line,
                            tool_use_id: str_at(b, "tool_use_id").unwrap_or_default().to_string(),
                            text,
                            is_error: b.get("is_error").and_then(Value::as_bool) == Some(true),
                            truncated,
                            size,
                            offset: 0,
                            partial: false,
                        });
                    }
                    _ => {} // image, document… : non affichés
                }
            }
        }
        _ => {}
    }
    if texts.is_empty() {
        return;
    }
    let raw = texts.join("\n");
    if let Some(entry) = user_entry(&raw, line, uuid) {
        out.push(entry);
    }
}

/// Message utilisateur à afficher, à partir de son texte brut.
fn user_entry(raw: &str, line: u32, uuid: Option<String>) -> Option<Entry> {
    // Commande `/…` : "<command-name>/review</command-name><command-args>x</command-args>".
    if let Some(name) = tag_content(raw, "command-name") {
        let args = tag_content(raw, "command-args").unwrap_or("");
        let text = format!("{name} {args}").trim().to_string();
        return (!text.is_empty()).then_some(Entry::User { line, uuid, text, command: true });
    }
    // Sortie d'une commande `/…` (affichée discrètement, sans les codes de couleur).
    if let Some(stdout) = tag_content(raw, "local-command-stdout") {
        let text = strip_ansi(stdout).trim().to_string();
        let (text, _) = truncate(&text);
        return (!text.is_empty()).then_some(Entry::Notice { line, uuid, text, code: None });
    }
    let mut text = raw.to_string();
    for tag in NOISE_SECTIONS.iter().copied().chain(["task-notification", "command-message"]) {
        text = remove_section(&text, tag);
    }
    // Texte collé (c'est ainsi que l'app envoie les messages) : Claude Code l'encadre de
    // `<pasted_content id="…">…</pasted_content id="…">` ; on ne garde que le contenu.
    let text = unwrap_tag(&text, "pasted_content");
    let text = text.trim();
    if text.is_empty() || text.starts_with("Caveat:") {
        return None;
    }
    if text.starts_with("[Request interrupted") {
        return Some(Entry::Notice { line, uuid, text: "Interrompu par l'utilisateur".into(), code: Some("interrupted".into()) });
    }
    Some(Entry::User { line, uuid, text: text.to_string(), command: false })
}

/// Retire les balises ouvrantes et fermantes `<tag …>` / `</tag …>` en gardant leur contenu.
fn unwrap_tag(text: &str, tag: &str) -> String {
    let (open, close) = (format!("<{tag}"), format!("</{tag}"));
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    loop {
        let next = [rest.find(&open), rest.find(&close)].into_iter().flatten().min();
        let Some(start) = next else { break };
        let len = if rest[start..].starts_with(&close) { close.len() } else { open.len() };
        // Vraie balise : le nom est suivi de `>` ou d'un espace (attributs), puis d'un `>`.
        let after = &rest[start + len..];
        let end = match after.chars().next() {
            Some('>') => Some(0),
            Some(c) if c.is_whitespace() => after.find('>').filter(|&e| !after[..e].contains('\n')),
            _ => None,
        };
        match end {
            Some(e) => {
                out.push_str(&rest[..start]);
                rest = &after[e + 1..];
            }
            None => {
                out.push_str(&rest[..start + len]);
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

fn parse_assistant(content: &Value, line: u32, uuid: Option<String>, timestamp: Option<String>, out: &mut Vec<Entry>) {
    let blocks: Vec<Value> = match content {
        Value::String(s) => vec![serde_json::json!({ "type": "text", "text": s })],
        Value::Array(b) => b.clone(),
        _ => return,
    };
    for b in &blocks {
        match str_at(b, "type") {
            Some("text") => {
                let text = str_at(b, "text").unwrap_or_default().trim();
                if !text.is_empty() {
                    out.push(Entry::Assistant { line, uuid: uuid.clone(), text: text.to_string() });
                }
            }
            Some("tool_use") => {
                if let Some(sent) = crate::messages::sent_in_block(b) {
                    let (text, truncated) = truncate(&sent.text);
                    out.push(Entry::Message {
                        line,
                        uuid: uuid.clone(),
                        id: str_at(b, "id").map(str::to_string),
                        sent: true,
                        peer: sent.to,
                        peer_name: None,
                        summary: sent.summary,
                        text,
                        truncated,
                        timestamp: timestamp.clone(),
                    });
                    continue;
                }
                let name = str_at(b, "name").unwrap_or("?").to_string();
                let input = b.get("input").cloned().unwrap_or(Value::Null);
                out.push(tool_entry(line, uuid.clone(), str_at(b, "id").unwrap_or_default(), name, &input));
            }
            Some("thinking") => {
                let text = str_at(b, "thinking").unwrap_or_default().trim();
                if !text.is_empty() {
                    let (text, truncated) = truncate(text);
                    out.push(Entry::Thinking { line, uuid: uuid.clone(), text, truncated });
                }
            }
            _ => {} // redacted_thinking, server_tool_use… : non affichés
        }
    }
}

/// Carte d'une action de l'agent, d'après le nom de l'outil et ses paramètres.
fn tool_entry(line: u32, uuid: Option<String>, id: &str, name: String, input: &Value) -> Entry {
    let s = |k: &str| str_at(input, k).map(str::to_string);
    let path = s("file_path").or_else(|| s("notebook_path"));
    let mut detail = None;
    let mut diff = None;
    let mut todos = None;
    let title = match name.as_str() {
        "Bash" | "PowerShell" => {
            detail = s("description");
            s("command").unwrap_or_default()
        }
        "Read" | "NotebookEdit" | "NotebookRead" => path.clone().unwrap_or_default(),
        "Edit" => {
            diff = Some(line_diff(&s("old_string").unwrap_or_default(), &s("new_string").unwrap_or_default()));
            path.clone().unwrap_or_default()
        }
        "MultiEdit" => {
            let mut lines = Vec::new();
            for (i, e) in input.get("edits").and_then(Value::as_array).into_iter().flatten().enumerate() {
                if i > 0 {
                    lines.push(DiffLine { op: "~", text: String::new() });
                }
                lines.extend(line_diff(str_at(e, "old_string").unwrap_or_default(), str_at(e, "new_string").unwrap_or_default()));
            }
            diff = Some(lines);
            path.clone().unwrap_or_default()
        }
        "Write" => {
            let (content, _) = truncate(&s("content").unwrap_or_default());
            diff = Some(content.lines().map(|l| DiffLine { op: "+", text: l.to_string() }).collect());
            path.clone().unwrap_or_default()
        }
        "Grep" | "Glob" => {
            detail = s("path");
            s("pattern").unwrap_or_default()
        }
        "WebFetch" => s("url").unwrap_or_default(),
        "WebSearch" => s("query").unwrap_or_default(),
        "Task" | "Agent" => s("description").unwrap_or_default(),
        "Skill" => s("skill").unwrap_or_default(),
        // Rapport final d'un sous-agent (fil d'un sous-agent, voir subagents.rs).
        "SubagentHandback" => truncate(&s("message").unwrap_or_default()).0,
        "TodoWrite" => {
            let list = todo_list(input);
            let title = format!("{} tâche(s)", list.len());
            todos = Some(list);
            title
        }
        _ => compact_json(input),
    };
    let (diff, diff_truncated) = match diff {
        Some(mut d) if d.len() > MAX_DIFF_LINES => {
            d.truncate(MAX_DIFF_LINES);
            (Some(d), true)
        }
        d => (d, false),
    };
    let path = path.filter(|_| diff.is_some());
    Entry::Tool { line, uuid, id: id.to_string(), name, title, detail, path, diff, diff_truncated, todos }
}

/// Tâches d'un appel `TodoWrite` (`input.todos`). Une tâche sans texte est ignorée ; un
/// statut absent compte comme `pending`.
fn todo_list(input: &Value) -> Vec<Todo> {
    let items = input.get("todos").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    items
        .iter()
        .filter_map(|t| {
            let content = str_at(t, "content")?.trim();
            if content.is_empty() {
                return None;
            }
            let (content, _) = truncate(content);
            let active_form = str_at(t, "activeForm").map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
            Some(Todo { content, status: str_at(t, "status").unwrap_or("pending").to_string(), active_form })
        })
        .collect()
}

/// Aperçu d'un appel d'outil pas encore fait (carte de permission, ADR 0008) : la même carte
/// que dans la conversation, différence de code comprise.
pub fn tool_preview(name: &str, input: &Value) -> Entry {
    tool_entry(0, None, "", name.to_string(), input)
}

/// Paramètres d'un outil inconnu, sur une ligne, raccourcis.
fn compact_json(v: &Value) -> String {
    if v.is_null() || v.as_object().is_some_and(|o| o.is_empty()) {
        return String::new();
    }
    let s = v.to_string();
    if s.chars().count() > 300 {
        format!("{}…", s.chars().take(300).collect::<String>())
    } else {
        s
    }
}

/// Texte d'un résultat d'outil : chaîne, ou blocs `text` (une image est signalée).
fn result_text(content: Option<&Value>) -> String {
    match content {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(blocks)) => blocks
            .iter()
            .filter_map(|b| match str_at(b, "type") {
                Some("text") => str_at(b, "text").map(str::to_string),
                Some("image") => Some("[image]".to_string()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// Coupe un texte trop long ([`MAX_TEXT_CHARS`]). Renvoie aussi s'il a été coupé.
fn truncate(s: &str) -> (String, bool) {
    match s.char_indices().nth(MAX_TEXT_CHARS) {
        Some((i, _)) => (s[..i].to_string(), true),
        None => (s.to_string(), false),
    }
}

/// Retire les séquences de couleur du terminal (`ESC[…m`).
fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for d in chars.by_ref() {
                    if d.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

// ---------------------------------------------------------------------------
// Différence de code
// ---------------------------------------------------------------------------

/// Différence ligne à ligne entre deux textes (plus longue sous-suite commune).
pub fn line_diff(old: &str, new: &str) -> Vec<DiffLine> {
    let a: Vec<&str> = if old.is_empty() { Vec::new() } else { old.lines().collect() };
    let b: Vec<&str> = if new.is_empty() { Vec::new() } else { new.lines().collect() };
    let line = |op, t: &str| DiffLine { op, text: t.to_string() };
    if a.len().saturating_mul(b.len()) > MAX_DIFF_CELLS {
        return a.iter().map(|t| line("-", t)).chain(b.iter().map(|t| line("+", t))).collect();
    }
    // lcs[i][j] : longueur de la plus longue sous-suite commune de a[i..] et b[j..].
    let (n, m) = (a.len(), b.len());
    let mut lcs = vec![vec![0u32; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            lcs[i][j] = if a[i] == b[j] { lcs[i + 1][j + 1] + 1 } else { lcs[i + 1][j].max(lcs[i][j + 1]) };
        }
    }
    let (mut i, mut j) = (0, 0);
    let mut out = Vec::with_capacity(n + m);
    while i < n || j < m {
        if i < n && j < m && a[i] == b[j] {
            out.push(line(" ", a[i]));
            i += 1;
            j += 1;
        } else if i < n && (j == m || lcs[i + 1][j] >= lcs[i][j + 1]) {
            // Les lignes retirées avant les lignes ajoutées.
            out.push(line("-", a[i]));
            i += 1;
        } else {
            out.push(line("+", b[j]));
            j += 1;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn texte_colle_sans_balises() {
        let raw = "<pasted_content id=\"2a56\">
Bonjour
<b>gras</b> et <pasted_contentx>
</pasted_content id=\"2a56\">";
        match user_entry(raw, 1, None) {
            Some(Entry::User { text, .. }) => assert_eq!(text, "Bonjour
<b>gras</b> et <pasted_contentx>"),
            _ => panic!("message attendu"),
        }
        assert_eq!(unwrap_tag("a <pasted_content>b</pasted_content> c", "pasted_content"), "a b c");
    }

    // Formes de lignes relevées dans de vrais fichiers de Claude Code (contenu inventé).
    const USER: &str = r#"{"parentUuid":null,"isSidechain":false,"promptId":"p1","type":"user","message":{"role":"user","content":"Corrige le menu\nsur mobile"},"uuid":"u1","timestamp":"2026-11-20T10:00:00.000Z","userType":"external","entrypoint":"cli","cwd":"C:\\Projets\\Site","sessionId":"s1","version":"2.1.0","gitBranch":"main"}"#;
    const COMMAND: &str = r#"{"type":"user","message":{"role":"user","content":"<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>main</command-args>"},"uuid":"u2"}"#;
    const META: &str = r#"{"type":"user","isMeta":true,"message":{"role":"user","content":[{"type":"text","text":"Base directory for this skill"}]},"uuid":"u3"}"#;
    const THINKING: &str = r#"{"parentUuid":"u1","isSidechain":false,"message":{"model":"claude-opus","id":"msg_1","type":"message","role":"assistant","content":[{"type":"thinking","thinking":"","signature":"x"}]},"requestId":"r1","type":"assistant","uuid":"a0"}"#;
    const TEXT: &str = r#"{"parentUuid":"a0","isSidechain":false,"message":{"id":"msg_1","type":"message","role":"assistant","content":[{"type":"text","text":"Je regarde **le menu**."}]},"type":"assistant","uuid":"a1"}"#;
    const BASH: &str = r#"{"message":{"id":"msg_1","role":"assistant","content":[{"type":"tool_use","id":"toolu_1","name":"Bash","input":{"command":"git status","description":"État du dépôt"},"caller":{"type":"direct"}}]},"type":"assistant","uuid":"a2"}"#;
    const BASH_RESULT: &str = r#"{"type":"user","message":{"role":"user","content":[{"tool_use_id":"toolu_1","type":"tool_result","content":"On branch main\nnothing to commit","is_error":false}]},"uuid":"u4","toolUseResult":{"stdout":"On branch main","stderr":"","interrupted":false}}"#;
    const EDIT: &str = r#"{"message":{"id":"msg_2","role":"assistant","content":[{"type":"tool_use","id":"toolu_2","name":"Edit","input":{"replace_all":false,"file_path":"C:\\Projets\\Site\\menu.js","old_string":"a\nb\nc","new_string":"a\nB\nc"}}]},"type":"assistant","uuid":"a3"}"#;
    const ERROR_RESULT: &str = r#"{"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":[{"type":"text","text":"Exit code 2"}],"is_error":true,"tool_use_id":"toolu_1"}]},"uuid":"u5"}"#;
    const INTERRUPTED: &str = r#"{"type":"user","message":{"role":"user","content":[{"type":"text","text":"[Request interrupted by user]"}]},"uuid":"u6"}"#;
    const SIDECHAIN: &str = r#"{"type":"assistant","isSidechain":true,"message":{"content":[{"type":"text","text":"sous-agent"}]},"uuid":"x"}"#;
    const OTHER: [&str; 4] = [
        r#"{"type":"file-history-snapshot","messageId":"m","snapshot":{},"isSnapshotUpdate":false}"#,
        r#"{"type":"system","subtype":"stop_hook_summary","hookCount":1,"uuid":"s"}"#,
        r#"{"type":"custom-title","customTitle":"Menu","sessionId":"s1"}"#,
        r#"{"type":"attachment","attachment":{"type":"user"},"uuid":"t"}"#,
    ];

    fn parse(lines: &[&str]) -> Vec<Entry> {
        let mut out = Vec::new();
        for (i, l) in lines.iter().enumerate() {
            parse_line(l, i as u32, &mut out);
        }
        out
    }

    #[test]
    fn parses_messages_and_tools() {
        let e = parse(&[USER, COMMAND, META, THINKING, TEXT, BASH, BASH_RESULT, EDIT, ERROR_RESULT, INTERRUPTED, SIDECHAIN]);
        assert_eq!(
            e[0],
            Entry::User { line: 0, uuid: Some("u1".into()), text: "Corrige le menu\nsur mobile".into(), command: false }
        );
        assert_eq!(e[1], Entry::User { line: 1, uuid: Some("u2".into()), text: "/review main".into(), command: true });
        assert_eq!(e[2], Entry::Assistant { line: 4, uuid: Some("a1".into()), text: "Je regarde **le menu**.".into() });
        let Entry::Tool { name, title, detail, diff, .. } = &e[3] else { panic!("{:?}", e[3]) };
        assert_eq!((name.as_str(), title.as_str(), detail.as_deref(), diff), ("Bash", "git status", Some("État du dépôt"), &None));
        let Entry::ToolResult { tool_use_id, text, is_error, line, .. } = &e[4] else { panic!() };
        assert_eq!((tool_use_id.as_str(), text.as_str(), *is_error, *line), ("toolu_1", "On branch main\nnothing to commit", false, 6));
        let Entry::Tool { name, path, diff: Some(diff), .. } = &e[5] else { panic!() };
        assert_eq!((name.as_str(), path.as_deref()), ("Edit", Some(r"C:\Projets\Site\menu.js")));
        let ops: Vec<_> = diff.iter().map(|d| format!("{}{}", d.op, d.text)).collect();
        assert_eq!(ops, [" a", "-b", "+B", " c"]);
        let Entry::ToolResult { text, is_error, .. } = &e[6] else { panic!() };
        assert_eq!((text.as_str(), *is_error), ("Exit code 2", true));
        assert_eq!(e[7], Entry::Notice { line: 9, uuid: Some("u6".into()), text: "Interrompu par l'utilisateur".into(), code: Some("interrupted".into()) });
        assert_eq!(e.len(), 8);
    }

    #[test]
    fn cross_conversation_messages_are_not_user_messages_nor_tools() {
        let sent = r#"{"type":"assistant","timestamp":"2026-11-10T08:00:00.000Z","message":{"content":[{"type":"text","text":"Je préviens."},{"type":"tool_use","id":"toolu_9","name":"SendMessage","input":{"to":"projet-ab","summary":"Fini","message":"Ticket fait"}}]},"uuid":"a"}"#;
        let received = r#"{"type":"user","isMeta":true,"timestamp":"2026-11-10T08:00:01.000Z","message":{"role":"user","content":"Another Claude session sent a message:\n<cross-session-message from=\"local_2329\" from-name=\"Matt Pocock skills setup\">\nTicket fait\n</cross-session-message>\n\nThis came from another Claude session."},"uuid":"r"}"#;
        let agent = r#"{"type":"user","isMeta":true,"message":{"content":"<agent-message from=\"a34d\">\nRapport\n</agent-message>"},"uuid":"g"}"#;
        let e = parse(&[sent, received, agent]);
        assert_eq!(e.len(), 3);
        assert!(matches!(&e[0], Entry::Assistant { .. }));
        assert_eq!(
            e[1],
            Entry::Message {
                line: 0,
                uuid: Some("a".into()),
                id: Some("toolu_9".into()),
                sent: true,
                peer: "projet-ab".into(),
                peer_name: None,
                summary: Some("Fini".into()),
                text: "Ticket fait".into(),
                truncated: false,
                timestamp: Some("2026-11-10T08:00:00.000Z".into()),
            }
        );
        let Entry::Message { sent, peer, peer_name, text, line, .. } = &e[2] else { panic!("{:?}", e[2]) };
        assert_eq!((*sent, peer.as_str(), peer_name.as_deref(), text.as_str(), *line), (false, "local_2329", Some("Matt Pocock skills setup"), "Ticket fait", 1));
    }

    #[test]
    fn ignores_unknown_technical_and_broken_lines() {
        let mut lines = OTHER.to_vec();
        lines.extend([r#"{"type":"user","message":{"content":"#, "pas du json", "", r#"{"type":"nouveau-type","user":"x"}"#]);
        assert!(parse(&lines).is_empty());
    }

    #[test]
    fn thinking_with_text_only() {
        // Texte présent : une entrée, à sa place dans la réponse ; texte vide (seule la
        // signature, versions récentes de Claude Code) ou masqué : rien.
        let with_text = r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"  Je vérifie d'abord le **menu**.\n","signature":"s"},{"type":"text","text":"Voilà."}]},"uuid":"a"}"#;
        let empty = r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"   ","signature":"s"},{"type":"redacted_thinking","data":"x"}]},"uuid":"b"}"#;
        let e = parse(&[with_text, empty, THINKING]);
        assert_eq!(
            e,
            [
                Entry::Thinking { line: 0, uuid: Some("a".into()), text: "Je vérifie d'abord le **menu**.".into(), truncated: false },
                Entry::Assistant { line: 0, uuid: Some("a".into()), text: "Voilà.".into() },
            ]
        );
        let long = format!(r#"{{"type":"assistant","message":{{"content":[{{"type":"thinking","thinking":"{}"}}]}}}}"#, "x".repeat(MAX_TEXT_CHARS + 5));
        let Entry::Thinking { text, truncated, .. } = &parse(&[&long])[0] else { panic!() };
        assert_eq!((text.chars().count(), *truncated), (MAX_TEXT_CHARS, true));
    }

    #[test]
    fn todo_write_keeps_the_full_list() {
        let line = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu_t","name":"TodoWrite","input":{"todos":[{"content":"Lire le code","status":"completed","activeForm":"Lecture du code"},{"content":"Corriger le menu","status":"in_progress","activeForm":"Correction du menu"},{"content":"Lancer les tests","status":"pending"},{"content":"  ","status":"pending"},{"status":"pending"}]}}]},"uuid":"a"}"#;
        let e = parse(&[line, BASH]);
        let Entry::Tool { name, title, todos: Some(todos), .. } = &e[0] else { panic!("{:?}", e[0]) };
        assert_eq!((name.as_str(), title.as_str()), ("TodoWrite", "3 tâche(s)"));
        let todo = |c: &str, s: &str, a: Option<&str>| Todo { content: c.into(), status: s.into(), active_form: a.map(Into::into) };
        assert_eq!(
            todos,
            &[
                todo("Lire le code", "completed", Some("Lecture du code")),
                todo("Corriger le menu", "in_progress", Some("Correction du menu")),
                todo("Lancer les tests", "pending", None),
            ]
        );
        // Les autres outils n'ont pas de liste, et le champ n'est pas envoyé à l'interface.
        assert!(matches!(&e[1], Entry::Tool { todos: None, .. }));
        let json = serde_json::to_value(&e[1]).unwrap();
        assert!(json.get("todos").is_none());
        assert_eq!(serde_json::to_value(&e[0]).unwrap()["todos"][1]["activeForm"], "Correction du menu");
        // Liste absente ou illisible : liste vide, sans erreur.
        let broken = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t2","name":"TodoWrite","input":{"todos":"?"}}]}}"#;
        assert!(matches!(&parse(&[broken])[0], Entry::Tool { todos: Some(t), .. } if t.is_empty()));
    }

    #[test]
    fn cleans_injected_sections() {
        let line = r#"{"type":"user","message":{"content":"<system-reminder>caché</system-reminder>\nVoici ma question"},"uuid":"u"}"#;
        let notif = r#"{"type":"user","message":{"content":"<task-notification>\n<task-id>1</task-id>\n</task-notification>"},"uuid":"u"}"#;
        let stdout = r#"{"type":"user","message":{"content":"<local-command-stdout>\u001b[1mModèle\u001b[22m : opus</local-command-stdout>"},"uuid":"u"}"#;
        let e = parse(&[line, notif, stdout]);
        assert_eq!(e.len(), 2);
        assert!(matches!(&e[0], Entry::User { text, .. } if text == "Voici ma question"));
        assert!(matches!(&e[1], Entry::Notice { text, .. } if text == "Modèle : opus"));
    }

    #[test]
    fn write_and_multiedit_diffs() {
        let write = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t","name":"Write","input":{"file_path":"x.txt","content":"un\ndeux"}}]}}"#;
        let multi = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"t2","name":"MultiEdit","input":{"file_path":"y.txt","edits":[{"old_string":"a","new_string":"b"},{"old_string":"c","new_string":""}]}}]}}"#;
        let e = parse(&[write, multi]);
        let Entry::Tool { diff: Some(d), .. } = &e[0] else { panic!() };
        assert_eq!(d.iter().map(|l| l.op).collect::<String>(), "++");
        let Entry::Tool { diff: Some(d), .. } = &e[1] else { panic!() };
        assert_eq!(d.iter().map(|l| l.op).collect::<String>(), "-+~-");
    }

    #[test]
    fn previews_tool_call() {
        let edit = serde_json::json!({"file_path": "C:\\p\\menu.js", "old_string": "a\nb", "new_string": "a\nc"});
        let Entry::Tool { name, title, path, diff: Some(d), diff_truncated, .. } = tool_preview("Edit", &edit) else { panic!() };
        assert_eq!((name.as_str(), title.as_str(), path.as_deref(), diff_truncated), ("Edit", "C:\\p\\menu.js", Some("C:\\p\\menu.js"), false));
        assert_eq!(d.iter().map(|l| format!("{}{}", l.op, l.text)).collect::<Vec<_>>(), [" a", "-b", "+c"]);
        let Entry::Tool { title, detail, diff, .. } = tool_preview("Bash", &serde_json::json!({"command": "npm test", "description": "Tests"})) else { panic!() };
        assert_eq!((title.as_str(), detail.as_deref(), diff), ("npm test", Some("Tests"), None));
        // Paramètres absents : carte vide, sans erreur.
        assert!(matches!(tool_preview("Write", &Value::Null), Entry::Tool { diff: Some(d), .. } if d.is_empty()));
    }

    #[test]
    fn reads_model_switch_from_model_command() {
        let line = r#"{"type":"user","message":{"role":"user","content":"<local-command-stdout>Set model to `Sonnet 5.5` and saved as your default for new sessions</local-command-stdout>"},"uuid":"u"}"#;
        let (mut out, mut meta) = (Vec::new(), Meta::default());
        parse_line_meta(line, 7, &mut out, &mut meta);
        assert_eq!(meta.model_switch, Some(ModelSwitch { name: "Sonnet 5.5".into(), line: 7 }));
        assert_eq!(model_switch_name("Set model to Opus 5.5 (1M context)").as_deref(), Some("Opus 5.5 (1M context)"));
        assert_eq!(model_switch_name("Modèle : opus"), None);
    }

    #[test]
    fn exposes_last_reply_time_and_cache_ttl() {
        let main = |ts: &str, cache: &str| {
            format!(
                r#"{{"type":"assistant","timestamp":"{ts}","message":{{"model":"claude-opus-5-5","id":"m{ts}","content":[],"usage":{{"input_tokens":1,"cache_creation_input_tokens":10,"cache_read_input_tokens":90000,"output_tokens":5{cache}}}}}}}"#
            )
        };
        let (mut out, mut meta) = (Vec::new(), Meta::default());
        // Réponse servie par le cache, sans écriture : durée de vie inconnue (rien d'exposé).
        parse_line_meta(&main("2026-12-01T10:00:00.000Z", ""), 0, &mut out, &mut meta);
        assert_eq!(meta.usage_at, crate::messages::iso_ms("2026-12-01T10:00:00.000Z"));
        assert!(meta.usage_at.is_some());
        assert_eq!(meta.cache_ttl_ms, None);
        // Écriture d'une heure : exposée.
        let one_hour = r#","cache_creation":{"ephemeral_5m_input_tokens":0,"ephemeral_1h_input_tokens":10}"#;
        parse_line_meta(&main("2026-12-01T10:01:00.000Z", one_hour), 1, &mut out, &mut meta);
        assert_eq!(meta.cache_ttl_ms, Some(CACHE_TTL_1H_MS));
        // Un sous-agent plus récent ne compte pas comme dernière réponse.
        let side = r#"{"type":"assistant","isSidechain":true,"timestamp":"2026-12-01T10:30:00.000Z","message":{"model":"claude-haiku-5-5","id":"s","content":[],"usage":{"input_tokens":9,"output_tokens":9,"cache_creation":{"ephemeral_5m_input_tokens":9}}}}"#;
        parse_line_meta(side, 2, &mut out, &mut meta);
        assert_eq!(meta.usage_at, crate::messages::iso_ms("2026-12-01T10:01:00.000Z"));
        assert_eq!(meta.cache_ttl_ms, Some(CACHE_TTL_1H_MS));
        // Écriture de 5 minutes ensuite.
        let five = r#","cache_creation":{"ephemeral_5m_input_tokens":10,"ephemeral_1h_input_tokens":0}"#;
        parse_line_meta(&main("2026-12-01T10:40:00.000Z", five), 3, &mut out, &mut meta);
        assert_eq!(meta.cache_ttl_ms, Some(CACHE_TTL_5M_MS));
        // Champs envoyés à l'interface (`cache_1h` reste interne).
        let json = serde_json::to_value(&meta).unwrap();
        assert_eq!(json["usageAt"], serde_json::json!(meta.usage_at.unwrap()));
        assert_eq!(json["cacheTtlMs"], serde_json::json!(CACHE_TTL_5M_MS));
        assert!(json.get("cache1h").is_none());
    }

    #[test]
    fn reads_model_mode_and_usage() {
        let lines = [
            r#"{"type":"attachment","attachment":{"type":"model","identity":{"modelId":"claude-opus-5-5[1m]","marketingName":"Opus 5.5 (1M context)","knowledgeCutoff":"June 2026"},"text":"…"},"uuid":"m"}"#,
            r#"{"type":"user","permissionMode":"default","message":{"role":"user","content":"Salut"},"uuid":"u1"}"#,
            r#"{"type":"assistant","message":{"model":"claude-opus-5-5","id":"msg_1","role":"assistant","content":[{"type":"thinking","thinking":""}],"usage":{"input_tokens":3,"cache_creation_input_tokens":100,"cache_read_input_tokens":5000,"output_tokens":40}},"uuid":"a1"}"#,
            r#"{"type":"assistant","message":{"model":"claude-opus-5-5","id":"msg_1","role":"assistant","content":[{"type":"text","text":"Bonjour"}],"usage":{"input_tokens":3,"cache_creation_input_tokens":100,"cache_read_input_tokens":5000,"output_tokens":40}},"uuid":"a2"}"#,
            r#"{"type":"user","permissionMode":"acceptEdits","message":{"role":"user","content":"Encore"},"uuid":"u2"}"#,
            r#"{"type":"assistant","message":{"model":"<synthetic>","id":"msg_x","role":"assistant","content":[{"type":"text","text":"API Error"}],"usage":{"input_tokens":0,"output_tokens":0}},"uuid":"ax"}"#,
            r#"{"type":"assistant","isSidechain":true,"message":{"model":"claude-haiku-5-5","id":"msg_s","content":[],"usage":{"input_tokens":9,"output_tokens":9}},"uuid":"s"}"#,
            r#"{"type":"assistant","message":{"model":"claude-opus-5-5","id":"msg_2","role":"assistant","content":[{"type":"text","text":"Voilà"}],"usage":{"input_tokens":1,"cache_creation_input_tokens":50,"cache_read_input_tokens":5100,"output_tokens":12}},"uuid":"a3"}"#,
            r#"{"type":"permission-mode","permissionMode":"plan","sessionId":"s1"}"#,
        ];
        let (mut out, mut meta) = (Vec::new(), Meta::default());
        for (i, l) in lines.iter().enumerate() {
            parse_line_meta(l, i as u32, &mut out, &mut meta);
        }
        assert_eq!(meta.model.as_deref(), Some("claude-opus-5-5"));
        assert_eq!(
            meta.model_identity,
            Some(ModelIdentity { id: "claude-opus-5-5[1m]".into(), name: Some("Opus 5.5 (1M context)".into()) })
        );
        assert_eq!((meta.permission_mode.as_deref(), meta.permission_mode_line), (Some("plan"), Some(8)));
        assert_eq!(
            meta.usage,
            Some(Usage { input_tokens: 1, cache_creation_input_tokens: 50, cache_read_input_tokens: 5100, output_tokens: 12 })
        );
        let outputs: Vec<_> = meta.outputs.iter().map(|o| (o.id.as_str(), o.tokens)).collect();
        assert_eq!(outputs, [("msg_1", 40), ("msg_2", 12)]);
        // Les éléments affichés ne changent pas.
        assert_eq!(out.len(), 5);
        // Une ligne sans ces informations laisse tout absent.
        let mut empty = Meta::default();
        parse_line_meta(USER, 0, &mut Vec::new(), &mut empty);
        assert_eq!(empty, Meta::default());
    }

    #[test]
    fn diff_keeps_common_lines() {
        let d = line_diff("a\nb\nc\nd", "a\nc\nd\ne");
        let s: Vec<_> = d.iter().map(|l| format!("{}{}", l.op, l.text)).collect();
        assert_eq!(s, [" a", "-b", " c", " d", "+e"]);
    }

    #[test]
    fn tool_results_preview_then_full_text_on_demand() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.jsonl");
        let long = "ligne de sortie\\n".repeat(100);
        let result = BASH_RESULT.replace("On branch main\\nnothing to commit", &long);
        std::fs::write(&path, format!("{USER}\n{BASH}\n{result}\n")).unwrap();
        let mut c = read_chunk(&path, 0, 0);
        preview_tool_results(&mut c.entries);
        let Entry::ToolResult { text, size, offset, partial, line, tool_use_id, .. } = c.entries.last().unwrap() else { panic!() };
        let full = "ligne de sortie\n".repeat(100);
        assert_eq!((text.chars().count(), *size, *partial, *line), (RESULT_PREVIEW_CHARS, full.chars().count(), true, 2));
        assert_eq!(*offset as usize, USER.len() + BASH.len() + 2);
        // Relue à sa position…
        assert_eq!(read_tool_result(&path, *offset, *line, tool_use_id).as_deref(), Some(full.as_str()));
        // …ou par son numéro de ligne si la position ne tombe plus sur elle.
        assert_eq!(read_tool_result(&path, 3, *line, tool_use_id).as_deref(), Some(full.as_str()));
        assert_eq!(read_tool_result(&path, *offset, *line, "autre"), None);
        // Un résultat court reste entier.
        std::fs::write(&path, format!("{BASH_RESULT}\n")).unwrap();
        let mut short = read_chunk(&path, 0, 0).entries;
        preview_tool_results(&mut short);
        assert!(matches!(&short[0], Entry::ToolResult { partial: false, size: 32, .. }));
    }

    /// Mesure (perf-interface 02) : taille JSON d'une première lecture, avant / après l'aperçu
    /// des résultats d'outils. `CM_MEASURE_JSONL=<fichier> cargo test measure -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn measure_first_read_payload() {
        let Ok(path) = std::env::var("CM_MEASURE_JSONL") else { return };
        let mut c = read_chunk(Path::new(&path), 0, 0);
        let before = serde_json::to_string(&c).unwrap().len();
        preview_tool_results(&mut c.entries);
        let after = serde_json::to_string(&c).unwrap().len();
        println!("{} entrées : {before} octets avant, {after} après", c.entries.len());
    }

    #[test]
    fn reads_incrementally_and_waits_for_complete_lines() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("s.jsonl");
        let mut f = std::fs::File::create(&path).unwrap();
        write!(f, "{USER}\n{}\n{TEXT}\n{}", OTHER[0], &BASH[..20]).unwrap();
        f.flush().unwrap();
        let c = read_chunk(&path, 0, 0);
        assert!(c.exists && !c.reset && !c.head_skipped);
        assert_eq!(c.entries.len(), 2);
        assert_eq!(c.line, 3);
        // La fin de la ligne en cours d'écriture arrive : elle est lue la fois suivante.
        write!(f, "{}\n{BASH_RESULT}\n", &BASH[20..]).unwrap();
        f.flush().unwrap();
        let c2 = read_chunk(&path, c.offset, c.line);
        assert_eq!(c2.entries.len(), 2);
        assert!(matches!(&c2.entries[0], Entry::Tool { line: 3, .. }));
        assert!(matches!(&c2.entries[1], Entry::ToolResult { line: 4, .. }));
        assert_eq!(c2.offset, std::fs::metadata(&path).unwrap().len());
        // Rien de neuf : morceau vide, même position.
        let c3 = read_chunk(&path, c2.offset, c2.line);
        assert!(c3.entries.is_empty() && c3.offset == c2.offset);
        // Fichier remplacé par un plus court : relu depuis le début.
        std::fs::write(&path, format!("{USER}\n")).unwrap();
        let c4 = read_chunk(&path, c2.offset, c2.line);
        assert!(c4.reset);
        assert_eq!((c4.entries.len(), c4.line), (1, 1));
        // Fichier absent (nouvelle conversation pas encore écrite).
        assert!(!read_chunk(&dir.path().join("absent.jsonl"), 0, 0).exists);
    }

    #[test]
    fn large_file_reads_only_the_tail_with_true_line_numbers() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("big.jsonl");
        let mut f = std::io::BufWriter::new(std::fs::File::create(&path).unwrap());
        let filler = OTHER[1];
        let count = (INITIAL_TAIL_BYTES as usize * 2) / filler.len();
        for _ in 0..count {
            writeln!(f, "{filler}").unwrap();
        }
        writeln!(f, "{USER}").unwrap();
        drop(f);
        let c = read_chunk(&path, 0, 0);
        assert!(c.head_skipped);
        assert_eq!(c.entries.len(), 1);
        assert!(matches!(&c.entries[0], Entry::User { line, .. } if *line as usize == count));
        assert_eq!(c.line as usize, count + 1);
    }

    #[test]
    fn locates_file_by_cwd_or_anywhere() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("C--Projets-Site");
        let b = dir.path().join("autre");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        std::fs::write(a.join("s1.jsonl"), "").unwrap();
        std::fs::write(b.join("s2.jsonl"), "").unwrap();
        assert_eq!(locate(dir.path(), "s1", Some(r"C:\Projets\Site")), Some(a.join("s1.jsonl")));
        assert_eq!(locate(dir.path(), "s2", Some(r"C:\Projets\Site")), Some(b.join("s2.jsonl")));
        assert_eq!(locate(dir.path(), "s3", None), None);
    }

    /// Lecture de vrais fichiers (lancé à la main : `cargo test real_ -- --ignored --nocapture`).
    #[test]
    #[ignore]
    fn real_conversation_read() {
        let root = dirs::home_dir().unwrap().join(".claude").join("projects");
        let mut files: Vec<_> = std::fs::read_dir(&root).unwrap().flatten()
            .flat_map(|d| std::fs::read_dir(d.path()).into_iter().flatten().flatten())
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|x| x == "jsonl"))
            .collect();
        files.sort_by_key(|p| std::cmp::Reverse(std::fs::metadata(p).map(|m| m.len()).unwrap_or(0)));
        for p in files.iter().take(5) {
            let t = std::time::Instant::now();
            let c = read_chunk(p, 0, 0);
            let kinds = c.entries.iter().fold(std::collections::BTreeMap::new(), |mut m, e| {
                let k = match e { Entry::User { .. } => "user", Entry::Assistant { .. } => "assistant", Entry::Thinking { .. } => "thinking", Entry::Tool { .. } => "tool", Entry::ToolResult { .. } => "result", Entry::Notice { .. } => "notice", Entry::Message { .. } => "message" };
                *m.entry(k).or_insert(0) += 1;
                m
            });
            println!("{} octets, {:?}, tête sautée {}, {:?}", std::fs::metadata(p).unwrap().len(), t.elapsed(), c.head_skipped, kinds);
        }
    }

    #[test]
    fn context_window_follows_models_ts() {
        assert_eq!(context_window("claude-opus-5-5"), Some(1_000_000));
        assert_eq!(context_window("claude-opus-5[1m]"), Some(1_000_000));
        assert_eq!(context_window("claude-sonnet-4-5-20250929"), Some(200_000));
        assert_eq!(context_window("claude-sonnet-4-6"), Some(1_000_000));
        assert_eq!(context_window("claude-haiku-4-5"), Some(200_000));
        assert_eq!(context_window("claude-haiku-5"), Some(1_000_000));
        assert_eq!(context_window("claude-fable-5-2"), Some(1_000_000));
        assert_eq!(context_window("claude-3-opus"), None);
        assert_eq!(context_window("<synthetic>"), None);
        let meta = Meta {
            model: Some("claude-sonnet-4-5".into()),
            model_identity: Some(ModelIdentity { id: "claude-sonnet-4-5[1m]".into(), name: None }),
            ..Default::default()
        };
        assert_eq!(meta_context_window(&meta), Some(1_000_000));
        let other = Meta { model_identity: Some(ModelIdentity { id: "claude-opus-5[1m]".into(), name: None }), ..meta.clone() };
        assert_eq!(meta_context_window(&other), Some(200_000));
    }
}

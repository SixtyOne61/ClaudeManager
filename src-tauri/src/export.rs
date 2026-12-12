//! Export Markdown d'une conversation (conversation-vivante 08).
//!
//! Le `.jsonl` est relu en entier ([`conversation::read_all`]), pas seulement la partie
//! affichée, puis converti : titre, projet et date en tête ; messages de l'utilisateur et
//! réponses de Claude ; une ligne par action (`> 🔧 Edit src/x.ts`) ; messages entre
//! conversations gardés. Résultats d'outils, raisonnement et remarques sont omis.
//!
//! Les libellés (« Projet », « Vous »…) viennent de l'interface, dans sa langue.

use crate::conversation::Entry;
use serde::Deserialize;

/// Libellés du fichier, traduits par l'interface.
#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Labels {
    pub project: String,
    pub date: String,
    /// Titre des messages de l'utilisateur.
    pub user: String,
    /// Titre des réponses de l'agent.
    pub assistant: String,
    /// « Message envoyé à » (suivi du nom de messagerie).
    pub sent_to: String,
    /// « Message reçu de » (suivi du nom de l'expéditeur).
    pub received_from: String,
}

/// En-tête du fichier.
pub struct Header<'a> {
    pub title: &'a str,
    pub project: Option<&'a str>,
    /// Horodatage ISO 8601 (UTC) de la première ligne datée.
    pub created_at: Option<&'a str>,
    /// Répertoire de travail : les chemins des actions sont écrits relativement à lui.
    pub cwd: Option<&'a str>,
}

/// Longueur maximale (caractères) du résumé d'une action.
const MAX_ACTION_CHARS: usize = 160;

/// Qui parle : un titre de section n'est écrit qu'au changement.
#[derive(PartialEq, Clone, Copy)]
enum Speaker {
    None,
    User,
    Assistant,
}

/// Convertit la conversation en Markdown.
pub fn to_markdown(header: &Header, entries: &[Entry], labels: &Labels) -> String {
    let mut out = format!("# {}\n\n", one_line(header.title));
    let mut meta = Vec::new();
    if let Some(p) = header.project.filter(|p| !p.trim().is_empty()) {
        meta.push(format!("- **{}** : {}\n", labels.project, one_line(p)));
    }
    if let Some(d) = header.created_at.and_then(format_date) {
        meta.push(format!("- **{}** : {}\n", labels.date, d));
    }
    if !meta.is_empty() {
        out.push_str(&meta.concat());
        out.push('\n');
    }
    out.push_str("---\n");
    let mut speaker = Speaker::None;
    for e in entries {
        match e {
            Entry::User { text, command, .. } => {
                let text = if *command { format!("`{}`", one_line(text)) } else { text.clone() };
                push_block(&mut out, &mut speaker, Speaker::User, &text, labels);
            }
            Entry::Assistant { text, .. } => push_block(&mut out, &mut speaker, Speaker::Assistant, text, labels),
            Entry::Tool { name, title, path, .. } => {
                let target = path.as_deref().map(|p| relative(p, header.cwd)).unwrap_or_else(|| title.clone());
                let line = shorten(&one_line(&format!("{name} {target}")));
                push_block(&mut out, &mut speaker, Speaker::Assistant, &format!("> 🔧 {line}"), labels);
            }
            Entry::Message { sent, peer, peer_name, summary, text, .. } => {
                let who = peer_name.as_deref().unwrap_or(peer);
                let label = if *sent { &labels.sent_to } else { &labels.received_from };
                let mut s = format!("**✉️ {label} {}**", one_line(who));
                if let Some(sum) = summary.as_deref().filter(|s| !s.trim().is_empty()) {
                    s.push_str(&format!(" — {}", one_line(sum)));
                }
                s.push_str("\n\n");
                s.push_str(text.trim());
                // Envoyé : fait partie de la réponse. Reçu : hors des deux rôles, la suite de
                // la conversation reprend sous un nouveau titre.
                let who = if *sent { Speaker::Assistant } else { Speaker::None };
                push_block(&mut out, &mut speaker, who, &s, labels);
            }
            // Résultats d'outils, raisonnement, remarques : omis.
            Entry::ToolResult { .. } | Entry::Thinking { .. } | Entry::Notice { .. } => {}
        }
    }
    out
}

/// Ajoute un paragraphe, précédé du titre de son rôle quand celui-ci change.
fn push_block(out: &mut String, current: &mut Speaker, who: Speaker, text: &str, labels: &Labels) {
    if who != *current && who != Speaker::None {
        let title = if who == Speaker::User { &labels.user } else { &labels.assistant };
        out.push_str(&format!("\n## {title}\n"));
    }
    *current = who;
    out.push('\n');
    out.push_str(text.trim_end());
    out.push('\n');
}

/// Date lisible : `2026-11-20 10:00 UTC`.
fn format_date(iso: &str) -> Option<String> {
    let (date, time) = iso.split_once('T')?;
    let hm = time.get(..5)?;
    Some(format!("{date} {hm} UTC"))
}

/// Texte sur une seule ligne (retours à la ligne remplacés par des espaces).
fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn shorten(s: &str) -> String {
    if s.chars().count() > MAX_ACTION_CHARS {
        format!("{}…", s.chars().take(MAX_ACTION_CHARS).collect::<String>())
    } else {
        s.to_string()
    }
}

/// Chemin relatif au répertoire de travail quand il est dedans (séparateurs `/`).
fn relative(path: &str, cwd: Option<&str>) -> String {
    let norm = |p: &str| p.replace('\\', "/");
    let p = norm(path);
    if let Some(c) = cwd.map(norm) {
        let c = c.trim_end_matches('/');
        if let Some(rest) = crate::vcs::strip_dir_prefix(&p, c).filter(|r| !c.is_empty() && !r.is_empty()) {
            return rest.to_string();
        }
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::conversation::read_all;
    use std::io::Write;

    fn labels() -> Labels {
        Labels {
            project: "Projet".into(),
            date: "Date".into(),
            user: "Vous".into(),
            assistant: "Claude".into(),
            sent_to: "Message envoyé à".into(),
            received_from: "Message reçu de".into(),
        }
    }

    // Petite conversation (formes de lignes de Claude Code, contenu inventé).
    const LINES: [&str; 9] = [
        r#"{"type":"user","message":{"role":"user","content":"Corrige le menu\nsur mobile"},"uuid":"u1","timestamp":"2026-11-20T10:00:00.000Z","cwd":"C:\\Projets\\Site"}"#,
        r#"{"type":"assistant","message":{"id":"m1","role":"assistant","content":[{"type":"thinking","thinking":"Je réfléchis","signature":"x"},{"type":"text","text":"Je regarde **le menu**."}]},"uuid":"a1","timestamp":"2026-11-20T10:00:05.000Z"}"#,
        r#"{"type":"assistant","message":{"id":"m1","role":"assistant","content":[{"type":"tool_use","id":"t1","name":"Edit","input":{"file_path":"C:\\Projets\\Site\\src\\menu.js","old_string":"a","new_string":"b"}}]},"uuid":"a2"}"#,
        r#"{"type":"user","message":{"role":"user","content":[{"tool_use_id":"t1","type":"tool_result","content":"RESULTAT SECRET","is_error":false}]},"uuid":"u2"}"#,
        r#"{"type":"assistant","message":{"id":"m2","role":"assistant","content":[{"type":"tool_use","id":"t2","name":"Bash","input":{"command":"npm test\n  --watch=false"}}]},"uuid":"a3"}"#,
        r#"{"type":"assistant","message":{"id":"m3","role":"assistant","content":[{"type":"text","text":"C'est corrigé."}]},"uuid":"a4"}"#,
        r#"{"type":"assistant","isSidechain":true,"message":{"content":[{"type":"text","text":"sous-agent"}]},"uuid":"x"}"#,
        r#"{"type":"user","message":{"role":"user","content":"<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>main</command-args>"},"uuid":"u3"}"#,
        r#"{"type":"user","isMeta":true,"message":{"role":"user","content":"<cross-session-message from=\"site-ab\" from-name=\"Site\">Le build passe.</cross-session-message>"},"uuid":"u4"}"#,
    ];

    #[test]
    fn converts_a_small_conversation_from_the_file() {
        let dir = std::env::temp_dir().join(format!("cm-export-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s1.jsonl");
        let mut f = std::fs::File::create(&path).unwrap();
        for l in LINES {
            writeln!(f, "{l}").unwrap();
        }
        drop(f);
        let chunk = read_all(&path);
        let header = Header {
            title: "Menu\nmobile",
            project: Some("Site"),
            created_at: Some("2026-11-20T10:00:00.000Z"),
            cwd: Some(r"C:\Projets\Site"),
        };
        let md = to_markdown(&header, &chunk.entries, &labels());
        let _ = std::fs::remove_dir_all(&dir);
        let expected = "# Menu mobile\n\n- **Projet** : Site\n- **Date** : 2026-11-20 10:00 UTC\n\n---\n\
\n## Vous\n\nCorrige le menu\nsur mobile\n\
\n## Claude\n\nJe regarde **le menu**.\n\n> 🔧 Edit src/menu.js\n\n> 🔧 Bash npm test --watch=false\n\nC'est corrigé.\n\
\n## Vous\n\n`/review main`\n\
\n**✉️ Message reçu de Site**\n\nLe build passe.\n";
        assert_eq!(md, expected);
        assert!(!md.contains("RESULTAT SECRET") && !md.contains("réfléchis") && !md.contains("sous-agent"));
    }

    #[test]
    fn relative_paths_and_dates() {
        assert_eq!(relative(r"C:\Projets\Site\src\x.ts", Some(r"c:\projets\site\")), "src/x.ts");
        assert_eq!(relative(r"C:\Projets\Sites\x.ts", Some(r"C:\Projets\Site")), "C:/Projets/Sites/x.ts");
        assert_eq!(relative("/a/b", None), "/a/b");
        // L'octet de coupe tombe au milieu de « é » : pas de panic.
        assert_eq!(relative(r"C:\Projets\aé\x.ts", Some(r"C:\Projets\ab")), "C:/Projets/aé/x.ts");
        assert_eq!(format_date("2026-11-20T10:00:00.000Z").as_deref(), Some("2026-11-20 10:00 UTC"));
        assert_eq!(format_date("hier"), None);
    }

    #[test]
    fn sent_message_stays_in_the_answer() {
        let e = vec![
            Entry::Assistant { line: 0, uuid: None, text: "Je préviens.".into() },
            Entry::Message {
                line: 1,
                uuid: None,
                id: None,
                sent: true,
                peer: "site-ab".into(),
                peer_name: None,
                summary: Some("build".into()),
                text: "Relance le build".into(),
                truncated: false,
                timestamp: None,
            },
        ];
        let h = Header { title: "T", project: None, created_at: None, cwd: None };
        let md = to_markdown(&h, &e, &labels());
        assert_eq!(md, "# T\n\n---\n\n## Claude\n\nJe préviens.\n\n**✉️ Message envoyé à site-ab** — build\n\nRelance le build\n");
    }
}

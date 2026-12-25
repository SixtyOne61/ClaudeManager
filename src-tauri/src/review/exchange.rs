//! Échanges de la boucle automatique : messages tapés au reviewer et à l'auteur, lecture du
//! verdict du reviewer et des réponses de l'auteur, et leur effet sur les fils de commentaire.
//! Les messages sont envoyés aux conversations : ils restent en français, non traduits.

use super::state::{Review, Severity, Speaker, Thread, ThreadMessage, ThreadVerdict};
use serde::Deserialize;

/// Contrat de réponse rappelé au reviewer.
const CONTRACT: &str = r#"Termine TOUJOURS ta réponse par un unique bloc ```json de cette forme (rien après) :

```json
{
  "verdict": "approved" | "changes_requested",
  "remarks": [
    { "file": "chemin/relatif/au/depot.ext", "lines": [12, 18], "severity": "blocking" | "suggestion" | "nit", "message": "problème et correction proposée" }
  ],
  "threads": [
    { "id": "r3", "status": "resolved" | "kept", "reply": "ta réponse à l'auteur" }
  ]
}
```

- `remarks` : tes NOUVELLES remarques seulement (liste vide si aucune), au plus 10, de la plus grave à la moins grave. `lines` : lignes du nouveau fichier, ou `null` pour une remarque sur le fichier entier.
- `severity` : `blocking` (bloquant), `suggestion` ou `nit` (détail).
- `threads` : pour chaque remarque déjà ouverte à laquelle l'auteur a répondu, dis si elle est résolue (`resolved`) ou maintenue (`kept`, avec `reply`).
- `approved` seulement s'il ne reste rien de bloquant."#;

/// Consigne de lecture : chaque appel d'outil isolé fait relire tout le contexte. Hors du pitch,
/// pour valoir aussi avec un pitch personnalisé ou un reviewer spécialisé. Elle ne limite pas ce
/// qui est lu.
const READING: &str = "Lis tout ce qui t'est utile, mais groupe tes lectures : lance en parallèle, dans une même réponse, les appels Read, Grep et Glob qui ne dépendent pas les uns des autres.";

/// Sections de contexte non vides (demande de l'utilisateur, résultat de la vérification…),
/// séparées par une ligne vide et suivies d'une ligne vide.
fn context_block(sections: &[String]) -> String {
    sections.iter().map(|s| s.trim()).filter(|s| !s.is_empty()).map(|s| format!("{s}\n\n")).collect()
}

/// Premier message du reviewer. `pitch` : sa consigne (voir `ReviewSettings::reviewer_pitch`),
/// vide pour un reviewer spécialisé sans ajout du projet (le CLAUDE.md du dépôt est chargé
/// avec `--agent`, vérifié sur Claude Code 2.1.346 : rien à rappeler). `context` : sections placées avant le diff (demande de
/// l'utilisateur à l'auteur, résultat de la vérification), vides ignorées.
pub fn reviewer_first(pitch: &str, root: &str, context: &[String], diff: &str, binaries: &[String]) -> String {
    let pitch = pitch.trim();
    let head = if pitch.is_empty() { String::new() } else { format!("{pitch}\n\n---\n\n") };
    let mut s = format!(
        "[Review] {head}Le dépôt est dans `{root}` (chemins du diff relatifs à ce dossier). Tu es en lecture seule : ne modifie aucun fichier, c'est l'auteur qui corrigera.\n\n{}Voici le diff à relire, tout ce qui sera poussé ; lis le code autour dans le dépôt si besoin. {READING}\n\n{}",
        context_block(context),
        inline_diff(diff)
    );
    if !binaries.is_empty() {
        s.push_str("\n\nFichiers binaires modifiés (non comparables, pour information) :\n");
        for b in binaries {
            s.push_str(&format!("- {b}\n"));
        }
    }
    s.push_str("\n\n");
    s.push_str(CONTRACT);
    s
}

/// Diff d'un message de suite. `previous` : dernier diff relu par le reviewer, s'il l'a encore
/// en contexte ; on n'envoie alors que ce qui a changé depuis, par fichier. Sinon (première
/// relecture après une reprise, instantané introuvable) : le diff complet.
pub fn followup_diff(previous: Option<&str>, current: &str) -> String {
    let Some(previous) = previous else { return format!("Nouveau diff complet :\n\n{}", inline_diff(current)) };
    let d = super::interdiff::compare(previous, current);
    if d.is_empty() {
        return "Le diff n'a pas changé depuis ta dernière relecture.".to_string();
    }
    let mut s = String::from("Changements depuis ta dernière relecture, par fichier.");
    let list = |title: &str, paths: &mut dyn Iterator<Item = &String>| {
        let items: String = paths.map(|p| format!("- {p}\n")).collect();
        if items.is_empty() { String::new() } else { format!("\n\n{title}\n{}", items.trim_end()) }
    };
    s.push_str(&list("Fichiers nouveaux dans le diff :", &mut d.added.iter().map(|(p, _)| p)));
    s.push_str(&list("Fichiers qui ne sont plus dans le diff (modification annulée) :", &mut d.removed.iter()));
    s.push_str(&list("Fichiers inchangés depuis ta dernière relecture (leur diff est celui que tu as déjà) :", &mut d.unchanged.iter()));
    let blocks: String = d.changed.iter().chain(&d.added).map(|(_, b)| b.as_str()).collect();
    if !blocks.is_empty() {
        s.push_str(&format!("\n\nNouveau diff complet de chaque fichier modifié ou ajouté depuis :\n\n{}", inline_diff(&blocks)));
    }
    s
}

/// Message de suite au reviewer : réponses de l'auteur aux fils, `context` (sections, voir
/// [`reviewer_first`]), puis le diff (voir [`followup_diff`]).
pub fn reviewer_followup(review: &Review, context: &[String], diff: &str) -> String {
    // `iteration == 0` : « Repasser par le reviewer », l'utilisateur relance la boucle.
    let head = if review.iteration == 0 {
        "L'utilisateur te redemande une relecture.".to_string()
    } else {
        format!("L'auteur a répondu et corrigé (itération {}).", review.iteration)
    };
    let mut s = format!(
        "[Review] {head} Les commentaires de l'utilisateur (`#cN`) sont des fils comme les tiens : donne aussi ton avis dessus.\n"
    );
    let pending: Vec<&Thread> = review.threads.iter().filter(|t| t.pending_for_reviewer).collect();
    if !pending.is_empty() {
        s.push_str("\nÉchanges depuis ta dernière relecture :\n");
        for t in pending {
            // Messages après la dernière intervention du reviewer (tous, pour un fil de l'utilisateur).
            let since = t.messages.iter().rposition(|m| m.speaker == Speaker::Reviewer).map_or(0, |i| i + 1);
            s.push_str(&format!("\n[Review #{}] {}\n", t.id, t.location()));
            for m in &t.messages[since..] {
                let who = if m.speaker == Speaker::User { "Utilisateur" } else { "Auteur" };
                s.push_str(&format!("{who} :\n{}\n", quote(&m.text)));
            }
        }
    }
    s.push('\n');
    s.push_str(&context_block(context));
    s.push_str(diff.trim_end());
    s.push_str("\n\n");
    s.push_str(FOLLOWUP_RULES);
    s.push_str("\n\n");
    s.push_str(CONTRACT);
    s
}

/// Consigne de suite au reviewer, contre le ping-pong.
const FOLLOWUP_RULES: &str = "Ne rouvre pas un point que tu as déjà résolu. Maintiens une remarque seulement si l'argument de l'auteur est faux, et dis pourquoi.";

/// Nombre maximum de remarques gardées par passage du reviewer.
const MAX_REMARKS: usize = 10;

/// Taille maximale du diff tapé dans un message ; au-delà, la fin est remplacée par la liste
/// des fichiers restants, que le reviewer lit lui-même dans le dépôt.
const MAX_INLINE_DIFF: usize = 60_000;

/// Diff dans un bloc de code (clôture de quatre accents graves : le diff peut en contenir trois).
fn inline_diff(diff: &str) -> String {
    let diff = diff.trim_end();
    if diff.len() <= MAX_INLINE_DIFF {
        return format!("````diff\n{diff}\n````");
    }
    // Garde les fichiers entiers qui tiennent, dans l'ordre ; liste les autres.
    let mut kept = String::new();
    let mut rest: Vec<String> = Vec::new();
    for (path, block) in super::interdiff::split_files(diff) {
        if rest.is_empty() && kept.len() + block.len() <= MAX_INLINE_DIFF {
            kept.push_str(&block);
        } else {
            rest.push(path);
        }
    }
    let mut s = format!("````diff\n{}\n````\n\nDiff trop long : lis directement dans le dépôt ces autres fichiers modifiés :\n", kept.trim_end());
    for f in rest {
        s.push_str(&format!("- {f}\n"));
    }
    s
}

/// Demande du message de commit (git) ou de la description de changelist (p4) à l'auteur.
pub fn commit_request(p4: bool) -> String {
    let what = if p4 { "une description de changelist Perforce" } else { "un message de commit git" };
    format!(
        "[Review] Propose {what} pour tout ce travail : une première ligne courte (moins de 72 caractères), une ligne vide, puis le détail utile. Réponds uniquement par ce message, sans bloc de code ni commentaire."
    )
}

/// Nettoie la réponse de l'auteur à [`commit_request`] : sans bloc de code autour.
pub fn clean_commit_message(reply: &str) -> String {
    let t = reply.trim();
    let t = t.strip_prefix("```").map(|rest| rest.split_once('\n').map_or("", |(_, body)| body)).unwrap_or(t);
    let t = t.trim_end().strip_suffix("```").unwrap_or(t);
    t.trim().to_string()
}

/// Erreur de push ou de submit envoyée à l'auteur (« Demander à l'auteur »).
pub fn push_error(p4: bool, output: &str) -> String {
    let what = if p4 { "Le submit Perforce" } else { "Le push git" };
    format!(
        "[Review] {what} de ce travail a échoué. Voici la sortie :\n\n```\n{}\n```\n\nExplique la cause et ce qu'il faut faire. Si la correction est dans ton périmètre (conflit, fichier oublié…), fais-la, mais ne pousse et ne soumets rien toi-même : c'est l'utilisateur qui approuvera à nouveau.",
        output.trim()
    )
}

/// Demande de reformatage, quand le bloc JSON est absent ou invalide.
pub const REFORMAT: &str = "[Review] Je n'ai pas pu lire ta conclusion. Réponds uniquement par le bloc ```json demandé (verdict, remarks, threads), sans rien d'autre.";

/// Message à l'auteur : les fils qui attendent sa réponse.
pub fn author_message(review: &Review) -> Option<String> {
    let pending: Vec<&Thread> = review.threads.iter().filter(|t| t.pending_for_author).collect();
    if pending.is_empty() {
        return None;
    }
    let mut s = String::from(
        "[Review] Un reviewer a relu ton travail (tout ce qui n'est pas encore poussé). Pour chaque remarque ci-dessous, corrige si elle est juste. Tu n'es pas obligé d'accepter : si une remarque est fausse ou hors sujet, ne change rien et explique pourquoi. Réponds point par point en reprenant l'identifiant de chaque remarque, sous la forme `[Review #r1] ta réponse`.\n",
    );
    for t in pending {
        let last = t.messages.iter().rev().find(|m| m.speaker != Speaker::Author);
        let sev = t.severity.map(|x| format!(" ({})", x.label())).unwrap_or_default();
        s.push_str(&format!("\n[Review #{}] {}{sev}\n{}\n", t.id, t.location(), quote(last.map(|m| m.text.as_str()).unwrap_or(""))));
    }
    Some(s)
}

/// Texte cité ligne à ligne (`> `), sans espaces autour.
pub(super) fn quote(text: &str) -> String {
    text.trim().lines().map(|l| format!("> {l}")).collect::<Vec<_>>().join("\n")
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Remark {
    pub file: String,
    #[serde(default)]
    pub lines: Option<Vec<u32>>,
    #[serde(default)]
    pub severity: Option<Severity>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct ThreadReply {
    pub id: String,
    #[serde(default)]
    pub status: ThreadVerdict,
    #[serde(default)]
    pub reply: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Verdict {
    pub verdict: String,
    #[serde(default)]
    pub remarks: Vec<Remark>,
    #[serde(default)]
    pub threads: Vec<ThreadReply>,
}

impl Verdict {
    pub fn approved(&self) -> bool {
        self.verdict == "approved"
    }
}

/// Lit le verdict dans la réponse du reviewer : le dernier bloc ```json, à défaut le dernier
/// objet JSON qui contient `"verdict"`. `None` : absent ou invalide.
pub fn parse_verdict(reply: &str) -> Option<Verdict> {
    let candidates = fenced_blocks(reply).into_iter().rev().chain(json_objects(reply).into_iter().rev());
    for c in candidates {
        if let Ok(v) = serde_json::from_str::<Verdict>(c.trim()) {
            if matches!(v.verdict.as_str(), "approved" | "changes_requested") {
                return Some(v);
            }
        }
    }
    None
}

/// Contenus des blocs ```json … ``` (ou ``` … ```).
fn fenced_blocks(text: &str) -> Vec<&str> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(start) = rest.find("```") {
        let after = &rest[start + 3..];
        let body_start = after.find('\n').map_or(after.len(), |i| i + 1);
        let body = &after[body_start..];
        let Some(end) = body.find("```") else { break };
        out.push(&body[..end]);
        rest = &body[end + 3..];
    }
    out
}

/// Objets JSON de premier niveau (accolades équilibrées, hors chaînes) qui contiennent
/// `"verdict"`.
fn json_objects(text: &str) -> Vec<&str> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let (mut depth, mut start, mut in_str, mut esc) = (0usize, 0usize, false, false);
    for (i, &b) in bytes.iter().enumerate() {
        if in_str {
            match (esc, b) {
                (true, _) => esc = false,
                (false, b'\\') => esc = true,
                (false, b'"') => in_str = false,
                _ => {}
            }
            continue;
        }
        match b {
            b'"' if depth > 0 => in_str = true,
            b'{' => {
                if depth == 0 {
                    start = i;
                }
                depth += 1;
            }
            b'}' if depth > 0 => {
                depth -= 1;
                if depth == 0 && text[start..=i].contains("\"verdict\"") {
                    out.push(&text[start..=i]);
                }
            }
            _ => {}
        }
    }
    out
}

/// Les [`MAX_REMARKS`] remarques gardées, dans l'ordre du reviewer (de la plus grave à la moins
/// grave) : les `blocking` en priorité, puis les autres.
fn kept_remarks(remarks: &[Remark]) -> Vec<&Remark> {
    let blocking = |i: &usize| remarks[*i].severity == Some(Severity::Blocking);
    let all = 0..remarks.len();
    let mut keep: Vec<usize> = all.clone().filter(blocking).chain(all.filter(|i| !blocking(i))).take(MAX_REMARKS).collect();
    keep.sort_unstable();
    keep.into_iter().map(|i| &remarks[i]).collect()
}

/// Applique le verdict aux fils : nouvelles remarques (fils `rN`, à transmettre à l'auteur),
/// réponses aux fils existants. Les identifiants inconnus sont ignorés.
pub fn apply_verdict(review: &mut Review, v: &Verdict, now: u64) {
    for t in &mut review.threads {
        t.pending_for_reviewer = false;
    }
    for r in &v.threads {
        let Some(t) = review.thread_mut(r.id.trim_start_matches('#')) else { continue };
        let resolved = r.status == ThreadVerdict::Resolved;
        if let Some(reply) = r.reply.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            t.messages.push(ThreadMessage { speaker: Speaker::Reviewer, text: reply.to_string(), at: now });
        }
        if resolved {
            t.resolution_proposed = true;
            t.pending_for_author = false;
        } else {
            t.pending_for_author = true;
        }
    }
    for r in kept_remarks(&v.remarks) {
        review.next_remark += 1;
        let lines = match r.lines.as_deref() {
            Some([a]) => Some((*a, *a)),
            Some([a, b, ..]) => Some(((*a).min(*b), (*a).max(*b))),
            _ => None,
        };
        review.threads.push(Thread {
            id: format!("r{}", review.next_remark),
            file: r.file.trim().replace('\\', "/").trim_start_matches("./").to_string(),
            lines,
            severity: r.severity,
            messages: vec![ThreadMessage { speaker: Speaker::Reviewer, text: r.message.trim().to_string(), at: now }],
            pending_for_author: true,
            ..Default::default()
        });
    }
}

/// Découpe la réponse de l'auteur par fil : chaque `#r3` / `#c2` ouvre la partie de ce fil.
/// Texte sans aucune marque : tout pour chacun des fils `pending`.
pub fn split_author_reply(reply: &str, pending: &[String]) -> Vec<(String, String)> {
    let mut marks: Vec<(usize, usize, String)> = Vec::new(); // (début de la marque, fin, id)
    let b = reply.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'#' && i + 2 < b.len() && matches!(b[i + 1], b'r' | b'c') && b[i + 2].is_ascii_digit() {
            let mut j = i + 2;
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            let id = reply[i + 1..j].to_string();
            if pending.iter().any(|p| p.eq_ignore_ascii_case(&id)) {
                // La marque commence au `[` de « [Review #r3] » s'il est là.
                let start = reply[..i].rfind('[').filter(|&k| reply[k..i].len() <= 8).unwrap_or(i);
                let end = if reply[j..].starts_with(']') { j + 1 } else { j };
                marks.push((start, end, id));
            }
            i = j;
        } else {
            i += 1;
        }
    }
    if marks.is_empty() {
        let all = reply.trim().to_string();
        return pending.iter().map(|id| (id.clone(), all.clone())).collect();
    }
    let mut out: Vec<(String, String)> = Vec::new();
    for (k, (_, end, id)) in marks.iter().enumerate() {
        let stop = marks.get(k + 1).map_or(reply.len(), |m| m.0);
        let text = reply[*end..stop].trim().trim_start_matches([':', '—', '-']).trim().to_string();
        match out.iter_mut().find(|(i, _)| i == id) {
            Some((_, t)) => {
                t.push_str("\n\n");
                t.push_str(&text);
            }
            None => out.push((id.clone(), text)),
        }
    }
    out
}

/// Enregistre la réponse de l'auteur dans les fils qui l'attendaient.
pub fn apply_author_reply(review: &mut Review, reply: &str, now: u64) {
    let pending: Vec<String> = review.threads.iter().filter(|t| t.pending_for_author).map(|t| t.id.clone()).collect();
    for (id, text) in split_author_reply(reply, &pending) {
        if let Some(t) = review.thread_mut(&id) {
            if !text.is_empty() {
                t.messages.push(ThreadMessage { speaker: Speaker::Author, text, at: now });
            }
            t.pending_for_author = false;
            t.pending_for_reviewer = true;
        }
    }
    // Fils oubliés dans la réponse : ils restent à transmettre au reviewer sans réponse.
    for t in review.threads.iter_mut().filter(|t| t.pending_for_author) {
        t.pending_for_author = false;
        t.pending_for_reviewer = true;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verdict_from_fenced_block() {
        let reply = "J'ai relu.\n\n```json\n{\"verdict\":\"changes_requested\",\"remarks\":[{\"file\":\"src/a.rs\",\"lines\":[3,5],\"severity\":\"bloquant\",\"message\":\"fuite\"}],\"threads\":[]}\n```\n";
        let v = parse_verdict(reply).unwrap();
        assert!(!v.approved());
        assert_eq!(v.remarks[0].lines, Some(vec![3, 5]));
    }

    #[test]
    fn verdict_from_bare_object_and_invalid() {
        assert!(parse_verdict("ok {\"verdict\":\"approved\"} fin").unwrap().approved());
        assert!(parse_verdict("pas de json").is_none());
        assert!(parse_verdict("```json\n{\"verdict\":\"peut-être\"}\n```").is_none());
        assert!(parse_verdict("```json\n{\"verdict\": \"approved\", \n```").is_none());
        // Accolade dans une chaîne.
        assert!(parse_verdict("{\"verdict\":\"approved\",\"remarks\":[],\"threads\":[{\"id\":\"r1\",\"status\":\"résolu\",\"reply\":\"ok }\"}]}").is_some());
    }

    #[test]
    fn verdict_new_vocabulary_and_unknown_values() {
        let mut r = Review::default();
        let v = parse_verdict("```json
{\"verdict\":\"changes_requested\",\"remarks\":[{\"file\":\"a\",\"severity\":\"blocking\",\"message\":\"A\"},{\"file\":\"b\",\"severity\":\"nit\",\"message\":\"B\"},{\"file\":\"c\",\"severity\":\"critique\",\"message\":\"C\"}]}
```").unwrap();
        apply_verdict(&mut r, &v, 1);
        let sev: Vec<_> = r.threads.iter().map(|t| t.severity).collect();
        assert_eq!(sev, [Some(Severity::Blocking), Some(Severity::Nit), Some(Severity::Suggestion)]);
        apply_author_reply(&mut r, "[Review #r1] ok [Review #r2] ok [Review #r3] ok", 2);
        let v = parse_verdict("{\"verdict\":\"changes_requested\",\"threads\":[{\"id\":\"r1\",\"status\":\"resolved\"},{\"id\":\"r2\",\"status\":\"kept\",\"reply\":\"Non.\"},{\"id\":\"r3\",\"status\":\"bof\"}]}").unwrap();
        apply_verdict(&mut r, &v, 3);
        assert!(r.threads[0].resolution_proposed);
        assert!(r.threads[1].pending_for_author && !r.threads[1].resolution_proposed);
        assert!(r.threads[2].pending_for_author && !r.threads[2].resolution_proposed);
    }

    fn review_with_remarks() -> Review {
        let mut r = Review::default();
        let v = parse_verdict("```json\n{\"verdict\":\"changes_requested\",\"remarks\":[{\"file\":\".\\\\src\\\\a.rs\",\"lines\":[7],\"message\":\"A\"},{\"file\":\"b.rs\",\"lines\":null,\"severity\":\"détail\",\"message\":\"B\"}]}\n```").unwrap();
        apply_verdict(&mut r, &v, 1);
        r
    }

    #[test]
    fn remarks_become_threads_for_the_author() {
        let r = review_with_remarks();
        assert_eq!(r.threads.len(), 2);
        assert_eq!(r.threads[0].id, "r1");
        assert_eq!(r.threads[0].file, "src/a.rs");
        assert_eq!(r.threads[0].lines, Some((7, 7)));
        assert_eq!(r.threads[1].lines, None);
        let msg = author_message(&r).unwrap();
        assert!(msg.contains("[Review #r1] src/a.rs:7\n> A"));
        assert!(msg.contains("[Review #r2] b.rs (détail)\n> B"));
    }

    #[test]
    fn author_reply_split_and_followup() {
        let mut r = review_with_remarks();
        apply_author_reply(&mut r, "Voilà.\n\n[Review #r1] Corrigé, merci.\n\n[Review #r2] : je préfère garder ça.", 2);
        assert_eq!(r.threads[0].messages.last().unwrap().text, "Corrigé, merci.");
        assert_eq!(r.threads[1].messages.last().unwrap().text, "je préfère garder ça.");
        assert!(r.threads.iter().all(|t| t.pending_for_reviewer && !t.pending_for_author));
        r.iteration = 1;
        let f = reviewer_followup(&r, &[], &followup_diff(None, "--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b\n"));
        assert!(f.contains("````diff\n--- a/x"));
        assert!(f.contains("[Review #r1] src/a.rs:7\nAuteur :\n> Corrigé, merci."));
        // Le reviewer résout r1, maintient r2 : seul r2 repart chez l'auteur.
        let v = parse_verdict("{\"verdict\":\"changes_requested\",\"threads\":[{\"id\":\"r1\",\"status\":\"résolu\"},{\"id\":\"#r2\",\"status\":\"maintenu\",\"reply\":\"Non.\"},{\"id\":\"r9\",\"status\":\"résolu\"}]}").unwrap();
        apply_verdict(&mut r, &v, 3);
        assert!(r.threads[0].resolution_proposed && !r.threads[0].pending_for_author);
        assert!(r.threads[1].pending_for_author);
        assert_eq!(r.open_count(), 1);
        assert!(author_message(&r).unwrap().contains("[Review #r2] b.rs (détail)\n> Non."));
    }

    #[test]
    fn author_reply_without_marks_goes_to_every_thread() {
        let mut r = review_with_remarks();
        apply_author_reply(&mut r, "Tout corrigé.", 2);
        assert!(r.threads.iter().all(|t| t.messages.last().unwrap().text == "Tout corrigé."));
    }

    #[test]
    fn split_ignores_unknown_ids() {
        let parts = split_author_reply("#r1 ok voir #r7 et #c2 fait", &["r1".into(), "c2".into()]);
        assert_eq!(parts, vec![("r1".into(), "ok voir #r7 et".into()), ("c2".into(), "fait".into())]);
    }

    #[test]
    fn long_diff_is_cut_at_a_file() {
        let one = |n: usize| format!("--- a/f{n}\n+++ b/f{n}\n@@ -1 +1 @@\n+{}\n", "x".repeat(20_000));
        let diff: String = (0..5).map(one).collect();
        let s = inline_diff(&diff);
        assert!(s.len() < MAX_INLINE_DIFF + 2_000);
        assert!(s.contains("+++ b/f1\n"));
        assert!(!s.contains("+++ b/f3\n"));
        assert!(s.contains("- f2\n- f3\n- f4\n"));
    }

    #[test]
    fn push_error_quotes_output() {
        let m = push_error(false, "  ! [rejected] main -> main (fetch first)\n");
        assert!(m.starts_with("[Review] Le push git"));
        assert!(m.contains("```\n! [rejected] main -> main (fetch first)\n```"));
    }

    #[test]
    fn commit_message_cleaned() {
        assert_eq!(clean_commit_message("```\nTitre\n\nCorps\n```"), "Titre\n\nCorps");
        assert_eq!(clean_commit_message("  Titre seul "), "Titre seul");
        assert!(commit_request(true).contains("changelist"));
    }

    #[test]
    fn first_message_has_contract_and_binaries() {
        let m = reviewer_first("Pitch", "C:/w", &[String::new()], "--- a/x\n+++ b/x\n", &["a.uasset".into()]);
        assert!(m.contains("````diff\n--- a/x\n+++ b/x\n````"));
        assert!(m.starts_with("[Review] Pitch"));
        assert!(m.contains("- a.uasset"));
        assert!(m.contains("\"verdict\""));
        // Section vide : ignorée.
        assert!(m.contains("c'est l'auteur qui corrigera.\n\nVoici le diff"));
    }

    #[test]
    fn first_message_with_agent() {
        let mut settings = super::super::ReviewSettings::default();
        // Sans ajout du projet : ni pitch de base, ni séparateur.
        let pitch = settings.reviewer_pitch("p", Some("securite"));
        assert_eq!(pitch, "");
        let m = reviewer_first(&pitch, "C:/w", &[], "--- a/x\n+++ b/x\n", &[]);
        assert!(m.starts_with("[Review] Le dépôt est dans `C:/w`"));
        assert!(m.contains(READING));
        assert!(!m.contains(super::super::DEFAULT_PITCH) && !m.contains("\n---\n"));
        assert!(m.contains("Tu es en lecture seule") && m.contains("````diff\n--- a/x") && m.contains("\"verdict\""));
        // Avec l'ajout du projet : gardé, sous « Propre à ce projet : », sans le pitch de base.
        settings.base_pitch = Some("Base".into());
        settings.projects.insert("p".into(), super::super::ReviewProjectSettings { pitch_addition: Some(" Pas de new. ".into()), ..Default::default() });
        let pitch = settings.reviewer_pitch("p", Some("securite"));
        let m = reviewer_first(&pitch, "C:/w", &[], "--- a/x\n+++ b/x\n", &[]);
        assert!(m.starts_with("[Review] Propre à ce projet :\nPas de new.\n\n---\n\nLe dépôt"));
        assert!(!m.contains("Base") && m.contains("\"verdict\""));
        // Sans agent : inchangé.
        assert_eq!(settings.reviewer_pitch("p", None), settings.pitch_for("p"));
        assert!(reviewer_first(&settings.pitch_for("p"), "C:/w", &[], "", &[]).starts_with("[Review] Base\n\nPropre à ce projet :\nPas de new.\n\n---\n\nLe dépôt"));
    }

    #[test]
    fn request_and_check_come_before_the_diff() {
        let request = super::super::request::section(&[super::super::request::Part::Message("Ajoute un export".into())]);
        let m = reviewer_first("Pitch", "C:/w", &[request, "Vérification `cargo test` : OK".into()], "--- a/x\n+++ b/x\n", &[]);
        let (ask, check, diff) = (m.find("> Ajoute un export").unwrap(), m.find("Vérification `cargo test` : OK").unwrap(), m.find("````diff").unwrap());
        assert!(ask < check && check < diff);
        assert!(m.contains("Ce que l'utilisateur a demandé à l'auteur"));
    }

    #[test]
    fn followup_sends_only_what_changed() {
        let file = |p: &str, b: &str| format!("--- a/{p}\n+++ b/{p}\n@@ -1 +1 @@\n{b}\n");
        let previous = format!("{}{}{}", file("same.rs", "+1"), file("edit.rs", "+2"), file("undone.rs", "+3"));
        let current = format!("{}{}{}", file("same.rs", "+1"), file("edit.rs", "+2 bis"), file("new.rs", "+4"));
        let d = followup_diff(Some(&previous), &current);
        assert!(d.contains("+2 bis") && d.contains("+++ b/new.rs"));
        assert!(!d.contains("+++ b/same.rs") && !d.contains("+++ b/undone.rs"));
        assert!(d.contains("inchangés depuis ta dernière relecture (leur diff est celui que tu as déjà) :\n- same.rs"));
        assert!(d.contains("plus dans le diff (modification annulée) :\n- undone.rs"));
        assert!(d.contains("nouveaux dans le diff :\n- new.rs"));
        // Rien n'a changé : une ligne.
        assert_eq!(followup_diff(Some(&previous), &previous), "Le diff n'a pas changé depuis ta dernière relecture.");
        // Sans instantané précédent : le diff complet.
        let full = followup_diff(None, &current);
        assert!(full.starts_with("Nouveau diff complet :") && full.contains("+++ b/same.rs"));
        let mut r = Review::default();
        r.iteration = 2;
        let f = reviewer_followup(&r, &["Vérification `x` : OK".into()], &d);
        assert!(f.find("Vérification").unwrap() < f.find("Changements depuis").unwrap());
        assert!(f.contains("(itération 2)"));
        // « Repasser par le reviewer » : pas d'« itération 0 ».
        r.iteration = 0;
        let f = reviewer_followup(&r, &[], &d);
        assert!(f.starts_with("[Review] L'utilisateur te redemande une relecture.") && !f.contains("itération 0"));
    }

    #[test]
    fn long_diff_cut_on_file_boundaries() {
        // Ligne supprimée en `-- ` (commentaire SQL) : pas un début de fichier.
        let mut big = String::from("--- a/big.sql\n+++ b/big.sql\n@@ -1,2 +1 @@\n-- commentaire\n");
        while big.len() < MAX_INLINE_DIFF - 10 {
            big.push_str("+x\n");
        }
        let gone = "--- a/gone.rs\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n";
        let last = "--- a/last.rs\n+++ b/last.rs\n@@ -1 +1 @@\n-a\n+b\n";
        let s = inline_diff(&format!("{big}{gone}{last}"));
        assert!(s.starts_with("````diff\n--- a/big.sql") && s.contains("-- commentaire\n+x"));
        assert!(!s.contains("+++ /dev/null"));
        assert!(s.ends_with("fichiers modifiés :\n- gone.rs\n- last.rs\n"));
    }

    #[test]
    fn at_most_ten_remarks_blocking_first() {
        // 12 remarques : les 2 dernières sont bloquantes.
        let remarks: Vec<String> = (1..=12)
            .map(|i| format!("{{\"file\":\"f{i}\",\"severity\":\"{}\",\"message\":\"m{i}\"}}", if i > 10 { "blocking" } else { "nit" }))
            .collect();
        let v = parse_verdict(&format!("{{\"verdict\":\"changes_requested\",\"remarks\":[{}]}}", remarks.join(","))).unwrap();
        let mut r = Review::default();
        apply_verdict(&mut r, &v, 1);
        assert_eq!(r.threads.len(), MAX_REMARKS);
        let files: Vec<&str> = r.threads.iter().map(|t| t.file.as_str()).collect();
        assert_eq!(files, ["f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f11", "f12"]);
        assert_eq!(r.threads.last().unwrap().id, "r10");
    }

    #[test]
    fn author_may_refuse_and_reviewer_avoids_ping_pong() {
        let mut r = review_with_remarks();
        assert!(author_message(&r).unwrap().contains("Tu n'es pas obligé d'accepter : si une remarque est fausse ou hors sujet, ne change rien et explique pourquoi."));
        apply_author_reply(&mut r, "ok", 2);
        assert!(reviewer_followup(&r, &[], "").contains("Ne rouvre pas un point que tu as déjà résolu"));
    }
}

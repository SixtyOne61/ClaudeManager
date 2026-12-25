//! Moteur de suggestions (voir GLOSSARY.md, « Suggestion », et `.scratch/suggestions/spec.md`).
//!
//! L'app repère des situations où une bonne pratique s'impose et la propose, sans jamais
//! agir seule. La détection n'utilise que des données déjà là (ligne d'état, configuration,
//! échanges entre conversations déjà repérés…), sans appel à un modèle.
//!
//! # Fonctionnement
//!
//! - Chaque règle ([`Rule`]) a un identifiant et une fonction de détection pure qui, à partir
//!   des [`Inputs`], renvoie les suggestions qu'elle voit, conversation par conversation,
//!   avec leur **palier** (`level`) : un nombre qui grandit quand la situation s'aggrave
//!   (60, 80, 90 % pour le contexte).
//! - [`compute`] applique les règles de [`RULES`] puis retire les règles coupées dans les
//!   réglages, les conversations archivées et les suggestions **ignorées** : « Ignorer »
//!   enregistre le palier et l'heure du clic ([`crate::config::Dismissal`]) ; la suggestion
//!   reparaît au palier suivant, ou quand la situation recommence après le clic
//!   ([`Suggestion::since`], par exemple après un `/compact`).
//! - L'app recalcule et émet [`EVT_SUGGESTIONS`] ([`Snapshot`]) quand une donnée change
//!   (contexte relevé, configuration enregistrée) ; l'interface (`src/suggestions.ts`)
//!   affiche l'icône 💡, le bandeau et l'action de chaque règle.
//!
//! # Ajouter une règle
//!
//! 1. Écrire sa fonction de détection (`fn(&Inputs) -> Vec<Suggestion>`), ajouter au besoin
//!    ses données à [`Inputs`], et la déclarer dans [`RULES`].
//! 2. Côté interface, déclarer son texte, son action et son libellé de réglage dans
//!    `SUGGESTION_RULES` (`src/suggestions.ts`).

use crate::config::{Config, Hub};
use crate::context::ContextInfo;
use crate::messages::Exchange;
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

/// Évènement : les suggestions ont changé (charge utile : [`Snapshot`]).
pub const EVT_SUGGESTIONS: &str = "suggestions";

/// Règle « Contexte rempli » : proposer un hand off.
pub const RULE_CONTEXT: &str = "context";
/// Paliers fixes de la règle « Contexte rempli », au-dessus du seuil réglable.
pub(crate) const CONTEXT_TIERS: [u32; 2] = [80, 90];
/// Bornes du seuil réglable.
pub(crate) const CONTEXT_THRESHOLD_RANGE: (u32, u32) = (10, 95);

/// Règle « Conversations qui ont échangé » : proposer de les regrouper dans un hub.
pub const RULE_HUB: &str = "hub";

/// Règle « Perforce » : la changelist de conversation n'a pas pu ouvrir un fichier (session
/// p4 expirée, serveur injoignable…), voir vcs/changelist.rs.
pub const RULE_P4: &str = "p4";

/// Règle « Cache expiré sur une grosse conversation » : son seul réglage (case, seuil en %).
/// Elle commande le bandeau de reprise ci-dessous, le même bandeau à la première frappe et la
/// carte avant l'envoi (côté interface, src/suggestions.ts et src/cacheWarning.ts).
pub const RULE_CACHE: &str = "cache";

/// Bandeau de la règle « cache expiré » à la reprise : une conversation reprise
/// (`claude --resume`) dont le cache a probablement expiré et dont le contexte est gros ;
/// proposer un hand off avant de tout relire au plein tarif (voir `.scratch/couts-tokens`).
/// Coupé avec la règle [`RULE_CACHE`] ; « Ne plus prévenir pour cette conversation » (clé
/// `cache` ignorée) le fait taire aussi.
pub const RULE_COLD_RESUME: &str = "cold_resume";

/// Règle « Vérifications du projet » : l'app a trouvé des commandes de vérification à lancer
/// en fin de tour (voir checks/detect). « Ignorer » vaut pour le projet (`ProjectChecks::dismissed`).
pub const RULE_CHECKS: &str = "checks";

/// Écarts entre les vérifications validées d'un projet et ce qu'il contient (voir checks/drift.rs).
/// Pas de réglage propre : une commande suspendue doit être signalée. Seules les commandes
/// nouvelles suivent [`RULE_CHECKS`]. Un refus vaut pour le projet (`ProjectChecks::refused`).
pub const RULE_CHECKS_DRIFT: &str = "checks_drift";

/// Données disponibles pour la détection.
pub struct Inputs<'a> {
    pub config: &'a Config,
    /// Dernier remplissage connu du contexte, par conversation.
    pub contexts: &'a HashMap<String, ContextInfo>,
    /// Paires de conversations qui ont échangé un message (premier message de chaque paire,
    /// voir `messages::ExchangeTracker`).
    pub exchanges: &'a [Exchange],
    /// Dernière erreur p4 de chaque conversation (voir vcs/changelist.rs).
    pub vcs_errors: &'a [(String, crate::vcs::changelist::VcsError)],
    /// Dernière reprise de chaque conversation dans le terminal intégré ([`ResumeStore`]).
    pub resumes: &'a HashMap<String, Resume>,
    /// Vérifications détectées, par conversation ([`crate::checks::ProposalStore`]).
    pub proposals: &'a HashMap<String, crate::checks::Proposal>,
}

/// Une suggestion pour une conversation.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Suggestion {
    pub rule: &'static str,
    pub session_id: String,
    /// Clé sous laquelle « Ignorer » est enregistré pour la conversation : l'identifiant de
    /// la règle, ou plus précis quand une règle peut proposer plusieurs choses à la même
    /// conversation (par exemple une par autre conversation).
    pub key: String,
    /// Palier courant : « Ignorer » masque la suggestion jusqu'à un palier plus élevé.
    pub level: u32,
    /// Début de la situation (ms) : une suggestion ignorée avant reparaît. `None` : « Ignorer »
    /// vaut tant que le palier ne monte pas.
    pub since: Option<u64>,
    /// Précisions pour l'interface (pourcentage…), propres à chaque règle.
    pub data: Value,
}

pub struct Rule {
    pub id: &'static str,
    pub detect: fn(&Inputs) -> Vec<Suggestion>,
}

/// Règles connues, dans l'ordre d'affichage des bandeaux.
pub const RULES: &[Rule] = &[
    Rule { id: RULE_CONTEXT, detect: detect_context },
    Rule { id: RULE_HUB, detect: detect_hub },
    Rule { id: RULE_P4, detect: detect_p4 },
    // Réglage commun à la règle « cache expiré » : coupée par son identifiant.
    Rule { id: RULE_CACHE, detect: detect_cold_resume },
    Rule { id: RULE_CHECKS, detect: detect_checks },
    Rule { id: RULE_CHECKS_DRIFT, detect: detect_checks_drift },
];

/// Ce que l'interface reçoit : le contexte de chaque conversation et les suggestions à afficher.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub contexts: Vec<ContextInfo>,
    pub suggestions: Vec<Suggestion>,
}

/// Palier atteint par un contexte rempli à `pct` % : le plus haut parmi le seuil réglé et
/// les paliers fixes au-dessus (80, 90). `None` : sous le seuil.
pub fn context_level(pct: f64, threshold: u32) -> Option<u32> {
    let t = threshold.clamp(CONTEXT_THRESHOLD_RANGE.0, CONTEXT_THRESHOLD_RANGE.1);
    std::iter::once(t).chain(CONTEXT_TIERS.into_iter().filter(|x| *x > t)).filter(|x| pct >= f64::from(*x)).max()
}

fn detect_context(i: &Inputs) -> Vec<Suggestion> {
    let threshold = i.config.suggestions.context_threshold;
    i.contexts
        .values()
        .filter_map(|c| {
            let level = context_level(c.used_percentage, threshold)?;
            Some(Suggestion {
                rule: RULE_CONTEXT,
                session_id: c.session_id.clone(),
                key: RULE_CONTEXT.into(),
                level,
                since: Some(c.since),
                data: json!({ "percent": c.used_percentage.round() }),
            })
        })
        .collect()
}

/// Hub (non archivé) d'une conversation.
fn active_hub<'a>(cfg: &'a Config, id: &str) -> Option<&'a Hub> {
    crate::hubs::hub_of(cfg, id).map(|(h, _)| h).filter(|h| h.archived.is_none())
}

/// Deux conversations (non archivées) qui ne sont pas dans un même hub ont échangé un
/// message : une suggestion dans chacune (clé `hub:<autre>`, « Ignorer » définitif : palier
/// unique, sans début). Données pour l'interface : l'autre conversation, l'expéditeur et le
/// destinataire du premier message (futurs coordinateur et exécutant), et, si l'une est déjà
/// dans un hub, ce hub et la conversation qui le rejoindrait (`joiner`) : l'autre si celle-ci
/// est dans un hub, sinon elle-même ; `leaves` : le hub que `joiner` quitterait (une
/// conversation est dans un hub au plus).
fn detect_hub(i: &Inputs) -> Vec<Suggestion> {
    let cfg = i.config;
    let mut out = Vec::new();
    for e in i.exchanges {
        // Une conversation archivée ne se regroupe pas : rien pour la paire.
        if cfg.archives.iter().any(|a| a.session_id == e.from || a.session_id == e.to) {
            continue;
        }
        let (hub_from, hub_to) = (active_hub(cfg, &e.from), active_hub(cfg, &e.to));
        if hub_from.zip(hub_to).is_some_and(|(a, b)| a.id == b.id) {
            continue;
        }
        for (me, other, my_hub, other_hub) in [(&e.from, &e.to, hub_from, hub_to), (&e.to, &e.from, hub_to, hub_from)] {
            let (hub, joiner, leaves) = match (my_hub, other_hub) {
                (Some(h), _) => (Some(h), Some(other), other_hub),
                (None, Some(h)) => (Some(h), Some(me), None),
                (None, None) => (None, None, None),
            };
            out.push(Suggestion {
                rule: RULE_HUB,
                session_id: me.clone(),
                key: format!("{RULE_HUB}:{other}"),
                level: 1,
                since: None,
                data: json!({
                    "other": other,
                    "from": e.from,
                    "to": e.to,
                    "hubId": hub.map(|h| &h.id),
                    "hubName": hub.map(|h| &h.name),
                    "joiner": joiner,
                    "leaves": leaves.map(|h| &h.name),
                }),
            });
        }
    }
    out
}

/// Une suggestion par conversation dont la dernière commande p4 a échoué. « Ignorer » vaut
/// jusqu'à l'erreur suivante (`since` : moment de l'erreur).
fn detect_p4(i: &Inputs) -> Vec<Suggestion> {
    i.vcs_errors
        .iter()
        .map(|(id, e)| Suggestion {
            rule: RULE_P4,
            session_id: id.clone(),
            key: RULE_P4.into(),
            level: 1,
            since: Some(e.at),
            data: json!({ "message": e.message }),
        })
        .collect()
}

/// Reprise d'une conversation dans le terminal intégré (`claude --resume`), avec ce que son
/// `.jsonl` disait à ce moment-là de la dernière réponse (voir `conversation::Meta`).
///
/// Source choisie : le `.jsonl`, lu une fois à la reprise, plutôt que la ligne d'état
/// (`ContextInfo`) : il donne l'heure exacte de la dernière réponse principale (sous-agents
/// exclus), la durée de vie réelle du cache (5 min ou 1 h, `usage.cache_creation`) et le
/// contexte en jetons ; la ligne d'état n'a qu'un pourcentage, daté de son dernier changement.
#[derive(Clone, Debug, PartialEq)]
pub struct Resume {
    /// Heure de la reprise (ms).
    pub at: u64,
    /// Heure de la dernière réponse avant la reprise (ms).
    pub reply_at: u64,
    /// Durée de vie du cache de cette réponse (ms, `conversation::cache_ttl_ms`).
    pub ttl_ms: u64,
    /// Contexte de cette réponse, en jetons (entrée + cache écrit + cache lu).
    pub tokens: u64,
    /// Fenêtre de contexte du modèle de cette réponse, si connue
    /// (`conversation::meta_context_window`).
    pub window: Option<u64>,
}

/// Fenêtre supposée quand ni la ligne d'état ni le modèle ne la donnent (valeur partagée avec
/// src/cacheWarning.ts, voir shared_rules.rs).
pub const FALLBACK_CONTEXT_WINDOW: u64 = 200_000;

/// Seuil de l'alerte « cache expiré » en jetons : `percent` % (borné) de la fenêtre de contexte.
pub fn cache_alert_tokens(percent: u32, window: Option<u64>) -> u64 {
    let (min, max) = crate::config::CACHE_ALERT_PERCENT_RANGE;
    window.unwrap_or(FALLBACK_CONTEXT_WINDOW) * u64::from(percent.clamp(min, max)) / 100
}

impl Resume {
    /// Reprise à `at` d'une conversation dont le `.jsonl` donne `meta` ; `None` sans réponse
    /// datée (rien à relire).
    pub fn from_meta(meta: &crate::conversation::Meta, at: u64) -> Option<Self> {
        let (reply_at, u) = (meta.usage_at?, meta.usage.as_ref()?);
        let tokens = u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens;
        let window = crate::conversation::meta_context_window(meta);
        Some(Self { at, reply_at, ttl_ms: crate::conversation::cache_ttl_ms(meta), tokens, window })
    }

    /// Le cache avait expiré à la reprise et le contexte dépasse `threshold` jetons : même
    /// décision que l'alerte avant envoi (`src/cacheWarning.ts`, `cacheWarningTokens`).
    pub fn is_cold(&self, threshold: u64) -> bool {
        self.at.saturating_sub(self.reply_at) > self.ttl_ms && self.tokens > threshold
    }
}

/// Dernière reprise de chaque conversation, gardée en mémoire par l'app (remplie par
/// `pty_resume`, voir [`note_resume`]).
#[derive(Default)]
pub struct ResumeStore(Mutex<HashMap<String, Resume>>);

impl ResumeStore {
    pub fn all(&self) -> HashMap<String, Resume> {
        self.0.lock().unwrap().clone()
    }

    /// Enregistre (ou oublie, sans réponse datée) la reprise d'une conversation.
    pub fn set(&self, session_id: &str, resume: Option<Resume>) {
        let mut map = self.0.lock().unwrap();
        match resume {
            Some(r) => map.insert(session_id.to_string(), r),
            None => map.remove(session_id),
        };
    }
}

/// Conversation reprise dans le terminal intégré : lit son `.jsonl` (hors du fil de la
/// commande), enregistre la reprise et émet les suggestions.
pub fn note_resume(app: &tauri::AppHandle, session_id: String, cwd: String) {
    use tauri::Manager;
    let app = app.clone();
    std::thread::spawn(move || {
        let root = app.state::<crate::AppState>().scanner.root().to_path_buf();
        let resume = crate::conversation::locate(&root, &session_id, Some(&cwd))
            .and_then(|p| Resume::from_meta(&crate::conversation::read_chunk(&p, 0, 0).meta, crate::fsutil::now_ms()));
        app.state::<ResumeStore>().set(&session_id, resume);
        crate::emit_suggestions(&app);
    });
}

/// Une conversation reprise alors que son cache avait expiré, sur un contexte de plus de
/// `cache_alert_percent` % de sa fenêtre (seuil partagé avec l'alerte avant envoi ; fenêtre
/// relevée par la ligne d'état, sinon celle du modèle) : proposer un hand
/// off. La suggestion disparaît dès la réponse suivante (le contexte relevé par la ligne
/// d'état est plus récent que la reprise : le prix est payé, le cache est de nouveau chaud).
/// « Ignorer » vaut jusqu'à une nouvelle réponse (`since` : la dernière réponse), même si la
/// conversation est reprise de nouveau (sortie de veille…).
fn detect_cold_resume(i: &Inputs) -> Vec<Suggestion> {
    let percent = i.config.suggestions.cache_alert_percent;
    let muted = |id: &str| i.config.conversations.get(id).is_some_and(|p| p.dismissed_suggestions.contains_key(RULE_CACHE));
    i.resumes
        .iter()
        .filter(|(id, r)| {
            if muted(id) {
                return false;
            }
            let ctx = i.contexts.get(*id);
            let window = ctx.and_then(|c| c.context_window_size).or(r.window);
            r.is_cold(cache_alert_tokens(percent, window)) && ctx.is_none_or(|c| c.at <= r.at)
        })
        .map(|(id, r)| Suggestion {
            rule: RULE_COLD_RESUME,
            session_id: id.clone(),
            key: RULE_COLD_RESUME.into(),
            level: 1,
            since: Some(r.reply_at),
            data: json!({ "tokens": r.tokens, "idleMs": r.at.saturating_sub(r.reply_at) }),
        })
        .collect()
}

/// Vérifications trouvées dans un projet qui n'a toujours pas de réglage : les activer.
fn detect_checks(i: &Inputs) -> Vec<Suggestion> {
    i.proposals
        .iter()
        .filter(|(_, p)| p.drifts.is_empty() && crate::checks::ProjectChecks::undecided(i.config, &p.root))
        .map(|(id, p)| Suggestion {
            rule: RULE_CHECKS,
            session_id: id.clone(),
            key: RULE_CHECKS.into(),
            level: 1,
            since: None,
            data: json!({ "projectKey": crate::sessions::encode_project_path(&p.root), "items": p.items }),
        })
        .collect()
}

/// Écarts qui attendent encore une réponse.
fn detect_checks_drift(i: &Inputs) -> Vec<Suggestion> {
    use crate::checks::drift::{Drift, Kind};
    let new_off = i.config.suggestions.disabled.iter().any(|d| d == RULE_CHECKS);
    i.proposals
        .iter()
        .filter_map(|(id, p)| {
            let key = crate::sessions::encode_project_path(&p.root);
            let checks = i.config.projects.get(&key).map(|p| p.checks.clone()).unwrap_or_default();
            let drifts: Vec<&Drift> = p.drifts.iter().filter(|d| d.pending(&checks, p.asked) && (p.asked || !new_off || d.kind != Kind::New)).collect();
            (!drifts.is_empty()).then(|| Suggestion {
                rule: RULE_CHECKS_DRIFT,
                session_id: id.clone(),
                key: RULE_CHECKS_DRIFT.into(),
                level: 1,
                since: None,
                data: json!({ "projectKey": key, "drifts": drifts, "asked": p.asked }),
            })
        })
        .collect()
}

/// La suggestion a été ignorée à un palier au moins aussi élevé, depuis le début de la
/// situation.
pub fn is_dismissed(cfg: &Config, s: &Suggestion) -> bool {
    let Some(d) = cfg.conversations.get(&s.session_id).and_then(|p| p.dismissed_suggestions.get(&s.key)) else {
        return false;
    };
    d.level >= s.level && s.since.is_none_or(|since| d.at >= since)
}

/// Suggestions à afficher : règles actives, conversations non archivées, non ignorées.
/// Triées par conversation, puis dans l'ordre de [`RULES`].
pub fn compute(i: &Inputs) -> Vec<Suggestion> {
    compute_with(RULES, i)
}

fn compute_with(rules: &[Rule], i: &Inputs) -> Vec<Suggestion> {
    let cfg = i.config;
    let archived: HashSet<&str> = cfg.archives.iter().map(|a| a.session_id.as_str()).collect();
    let mut out: Vec<(usize, Suggestion)> = rules
        .iter()
        .enumerate()
        .filter(|(_, r)| !cfg.suggestions.disabled.iter().any(|d| d == r.id))
        .flat_map(|(n, r)| (r.detect)(i).into_iter().map(move |s| (n, s)))
        .filter(|(_, s)| !archived.contains(s.session_id.as_str()) && !is_dismissed(cfg, s))
        .collect();
    out.sort_by(|(na, a), (nb, b)| a.session_id.cmp(&b.session_id).then(na.cmp(nb)).then(a.key.cmp(&b.key)));
    out.into_iter().map(|(_, s)| s).collect()
}

/// Contexte de chaque conversation et suggestions, pour l'interface.
pub fn snapshot(i: &Inputs) -> Snapshot {
    let mut contexts: Vec<ContextInfo> = i.contexts.values().cloned().collect();
    contexts.sort_by(|a, b| a.session_id.cmp(&b.session_id));
    Snapshot { contexts, suggestions: compute(i) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{ArchiveEntry, Dismissal, HubRole};

    fn ctx(id: &str, pct: f64, since: u64) -> ContextInfo {
        ContextInfo { session_id: id.into(), used_percentage: pct, context_window_size: None, tokens: None, at: since + 1, since }
    }

    fn contexts(list: &[ContextInfo]) -> HashMap<String, ContextInfo> {
        list.iter().map(|c| (c.session_id.clone(), c.clone())).collect()
    }

    fn dismiss(cfg: &mut Config, id: &str, key: &str, level: u32, at: u64) {
        cfg.conversations.entry(id.into()).or_default().dismissed_suggestions.insert(key.into(), Dismissal { level, at });
    }

    fn levels(cfg: &Config, ctxs: &HashMap<String, ContextInfo>) -> Vec<(String, u32)> {
        compute(&Inputs { config: cfg, contexts: ctxs, exchanges: &[], vcs_errors: &[], resumes: &HashMap::new(), proposals: &HashMap::new() }).into_iter().map(|s| (s.session_id, s.level)).collect()
    }

    #[test]
    fn context_thresholds_and_tiers() {
        // Seuil par défaut : paliers 60 → 80 → 90.
        assert_eq!(context_level(0.0, 60), None);
        assert_eq!(context_level(59.9, 60), None);
        assert_eq!(context_level(60.0, 60), Some(60));
        assert_eq!(context_level(79.0, 60), Some(60));
        assert_eq!(context_level(80.0, 60), Some(80));
        assert_eq!(context_level(89.9, 60), Some(80));
        assert_eq!(context_level(90.0, 60), Some(90));
        assert_eq!(context_level(100.0, 60), Some(90));
        // Seuil réglé plus haut : les paliers fixes en dessous disparaissent.
        assert_eq!(context_level(84.0, 85), None);
        assert_eq!(context_level(86.0, 85), Some(85));
        assert_eq!(context_level(95.0, 85), Some(90));
        assert_eq!(context_level(70.0, 40), Some(40));
        // Seuil hors bornes : ramené entre 10 et 95.
        assert_eq!(context_level(5.0, 0), None);
        assert_eq!(context_level(10.0, 0), Some(10));
        assert_eq!(context_level(99.0, 200), Some(95));
    }

    #[test]
    fn context_rule_suggests_hand_off() {
        let cfg = Config::default();
        let c = contexts(&[ctx("a", 72.4, 10), ctx("b", 12.0, 10), ctx("c", 91.0, 10)]);
        let got = compute(&Inputs { config: &cfg, contexts: &c, exchanges: &[], vcs_errors: &[], resumes: &HashMap::new(), proposals: &HashMap::new() });
        assert_eq!(got.len(), 2);
        assert_eq!(
            got[0],
            Suggestion { rule: RULE_CONTEXT, session_id: "a".into(), key: "context".into(), level: 60, since: Some(10), data: json!({"percent": 72.0}) }
        );
        assert_eq!((got[1].session_id.as_str(), got[1].level), ("c", 90));
        // Seuil réglable.
        let mut cfg = Config::default();
        cfg.suggestions.context_threshold = 75;
        assert_eq!(levels(&cfg, &c), vec![("c".into(), 90)]);
    }

    #[test]
    fn dismissed_until_next_tier() {
        let mut cfg = Config::default();
        dismiss(&mut cfg, "a", RULE_CONTEXT, 60, 100);
        // Ignorée à 60 % : masquée tant que le palier reste 60.
        assert_eq!(levels(&cfg, &contexts(&[ctx("a", 65.0, 50)])), vec![]);
        assert_eq!(levels(&cfg, &contexts(&[ctx("a", 79.9, 50)])), vec![]);
        // Palier suivant : elle reparaît.
        assert_eq!(levels(&cfg, &contexts(&[ctx("a", 80.0, 50)])), vec![("a".into(), 80)]);
        // Ignorée à 80 % : reparaît à 90 %.
        dismiss(&mut cfg, "a", RULE_CONTEXT, 80, 120);
        assert_eq!(levels(&cfg, &contexts(&[ctx("a", 85.0, 50)])), vec![]);
        assert_eq!(levels(&cfg, &contexts(&[ctx("a", 93.0, 50)])), vec![("a".into(), 90)]);
        // Ignorée à 90 % : plus rien au-dessus.
        dismiss(&mut cfg, "a", RULE_CONTEXT, 90, 130);
        assert_eq!(levels(&cfg, &contexts(&[ctx("a", 99.0, 50)])), vec![]);
        // Une autre conversation n'est pas concernée.
        assert_eq!(levels(&cfg, &contexts(&[ctx("b", 65.0, 50)])), vec![("b".into(), 60)]);
    }

    #[test]
    fn dismissal_forgotten_when_context_restarts() {
        let mut cfg = Config::default();
        dismiss(&mut cfg, "a", RULE_CONTEXT, 90, 100);
        // `/compact` après le clic : le remplissage repart (since = 200), la suggestion
        // reparaît dès le premier palier.
        assert_eq!(levels(&cfg, &contexts(&[ctx("a", 62.0, 200)])), vec![("a".into(), 60)]);
        // Sans `since` (règle sans début), « Ignorer » vaut pour de bon à ce palier.
        let s = Suggestion { rule: RULE_CONTEXT, session_id: "a".into(), key: "context".into(), level: 60, since: None, data: Value::Null };
        assert!(is_dismissed(&cfg, &s));
    }

    #[test]
    fn disabled_rules_and_archived_conversations() {
        let c = contexts(&[ctx("a", 72.0, 10), ctx("z", 95.0, 10)]);
        let mut cfg = Config::default();
        cfg.archives.push(ArchiveEntry { session_id: "z".into(), ..Default::default() });
        assert_eq!(levels(&cfg, &c), vec![("a".into(), 60)]);
        cfg.suggestions.disabled.push(RULE_CONTEXT.into());
        assert_eq!(levels(&cfg, &c), vec![]);
    }

    #[test]
    fn engine_sorts_and_keys_per_rule() {
        // Deux règles fictives : l'ordre suit la conversation puis RULES ; « Ignorer » vaut
        // pour une clé seulement.
        fn first(_: &Inputs) -> Vec<Suggestion> {
            ["b", "a"].iter().map(|id| Suggestion { rule: "first", session_id: (*id).into(), key: "first".into(), level: 1, since: None, data: Value::Null }).collect()
        }
        fn second(_: &Inputs) -> Vec<Suggestion> {
            ["x", "y"]
                .iter()
                .map(|o| Suggestion { rule: "second", session_id: "a".into(), key: format!("second:{o}"), level: 1, since: None, data: Value::Null })
                .collect()
        }
        let rules = [Rule { id: "first", detect: first }, Rule { id: "second", detect: second }];
        let mut cfg = Config::default();
        let none = HashMap::new();
        let keys = |cfg: &Config| -> Vec<(String, String)> {
            compute_with(&rules, &Inputs { config: cfg, contexts: &none, exchanges: &[], vcs_errors: &[], resumes: &HashMap::new(), proposals: &HashMap::new() }).into_iter().map(|s| (s.session_id, s.key)).collect()
        };
        let pair = |a: &str, b: &str| (a.to_string(), b.to_string());
        assert_eq!(keys(&cfg), vec![pair("a", "first"), pair("a", "second:x"), pair("a", "second:y"), pair("b", "first")]);
        dismiss(&mut cfg, "a", "second:x", 1, 0);
        assert_eq!(keys(&cfg), vec![pair("a", "first"), pair("a", "second:y"), pair("b", "first")]);
        cfg.suggestions.disabled.push("first".into());
        assert_eq!(keys(&cfg), vec![pair("a", "second:y")]);
    }

    #[test]
    fn snapshot_serializes_for_the_interface() {
        let cfg = Config::default();
        let c = contexts(&[ctx("a", 80.0, 3)]);
        let v = serde_json::to_value(snapshot(&Inputs { config: &cfg, contexts: &c, exchanges: &[], vcs_errors: &[], resumes: &HashMap::new(), proposals: &HashMap::new() })).unwrap();
        assert_eq!(
            v,
            json!({
                "contexts": [{"sessionId": "a", "usedPercentage": 80.0, "at": 4, "since": 3}],
                "suggestions": [{"rule": "context", "sessionId": "a", "key": "context", "level": 80, "since": 3, "data": {"percent": 80.0}}]
            })
        );
    }

    fn exchange(from: &str, to: &str) -> Exchange {
        Exchange { from: from.into(), to: to.into() }
    }

    /// (conversation, clé, hub proposé, conversation qui le rejoindrait, hub quitté)
    type HubSuggestion = (String, String, Option<String>, Option<String>, Option<String>);

    fn hub_suggestions(cfg: &Config, exchanges: &[Exchange]) -> Vec<HubSuggestion> {
        let none = HashMap::new();
        compute(&Inputs { config: cfg, contexts: &none, exchanges, vcs_errors: &[], resumes: &HashMap::new(), proposals: &HashMap::new() })
            .into_iter()
            .filter(|s| s.rule == RULE_HUB)
            .map(|s| {
                let text = |k: &str| s.data[k].as_str().map(str::to_string);
                (s.session_id.clone(), s.key.clone(), text("hubName"), text("joiner"), text("leaves"))
            })
            .collect()
    }

    fn hub(cfg: &mut Config, name: &str, members: &[(&str, HubRole)]) -> String {
        let id = crate::hubs::create(cfg, name, None, 1).unwrap();
        for (m, role) in members {
            crate::hubs::set_member(cfg, &id, m, *role).unwrap();
        }
        id
    }

    #[test]
    fn hub_rule_suggests_grouping_both_conversations() {
        let mut cfg = Config::default();
        let ex = [exchange("a", "b")];
        let s = |id: &str, key: &str| (id.to_string(), key.to_string(), None, None, None);
        assert_eq!(hub_suggestions(&cfg, &ex), vec![s("a", "hub:b"), s("b", "hub:a")]);
        // Données : l'autre conversation, l'expéditeur et le destinataire du premier message.
        let none = HashMap::new();
        let all = compute(&Inputs { config: &cfg, contexts: &none, exchanges: &ex, vcs_errors: &[], resumes: &HashMap::new(), proposals: &HashMap::new() });
        assert_eq!(
            all[1].data,
            json!({"other": "a", "from": "a", "to": "b", "hubId": null, "hubName": null, "joiner": null, "leaves": null})
        );
        assert_eq!((all[1].level, all[1].since), (1, None));

        // « Ignorer » : définitif pour cette paire, dans cette conversation.
        dismiss(&mut cfg, "a", "hub:b", 1, 0);
        assert_eq!(hub_suggestions(&cfg, &ex), vec![s("b", "hub:a")]);
        // Règle coupée.
        cfg.suggestions.disabled.push(RULE_HUB.into());
        assert!(hub_suggestions(&cfg, &ex).is_empty());
    }

    #[test]
    fn hub_rule_proposes_existing_hub() {
        let mut cfg = Config::default();
        let ex = [exchange("a", "b")];
        // Déjà dans un même hub : rien.
        let h = hub(&mut cfg, "Refonte", &[("a", HubRole::Coordinateur), ("b", HubRole::Executant)]);
        assert!(hub_suggestions(&cfg, &ex).is_empty());
        // L'une seulement dans un hub : y ajouter l'autre.
        crate::hubs::remove_member(&mut cfg, &h, "b").unwrap();
        let some = |x: &str| Some(x.to_string());
        assert_eq!(
            hub_suggestions(&cfg, &ex),
            vec![
                ("a".into(), "hub:b".into(), some("Refonte"), some("b"), None),
                ("b".into(), "hub:a".into(), some("Refonte"), some("b"), None),
            ]
        );
        // Chacune dans un hub différent : chacune propose d'accueillir l'autre, qui quitterait le sien.
        hub(&mut cfg, "Site", &[("b", HubRole::Pair)]);
        assert_eq!(
            hub_suggestions(&cfg, &ex),
            vec![
                ("a".into(), "hub:b".into(), some("Refonte"), some("b"), some("Site")),
                ("b".into(), "hub:a".into(), some("Site"), some("a"), some("Refonte")),
            ]
        );
        // Un hub archivé ne compte pas.
        crate::hubs::mark_archived(&mut cfg, &h, vec![], 2).unwrap();
        assert_eq!(hub_suggestions(&cfg, &ex)[0], ("a".into(), "hub:b".into(), some("Site"), some("a"), None));
        // L'une est archivée : rien pour la paire.
        cfg.archives.push(ArchiveEntry { session_id: "a".into(), ..Default::default() });
        assert!(hub_suggestions(&cfg, &ex).is_empty());
    }

    #[test]
    fn p4_errors_until_dismissed() {
        let mut cfg = Config::default();
        let none = HashMap::new();
        let errs = vec![("s1".to_string(), crate::vcs::changelist::VcsError { message: "session expired".into(), at: 100 })];
        let got = compute(&Inputs { config: &cfg, contexts: &none, exchanges: &[], vcs_errors: &errs, resumes: &HashMap::new(), proposals: &HashMap::new() });
        assert_eq!(got.len(), 1);
        assert_eq!(got[0].rule, RULE_P4);
        assert_eq!(got[0].data["message"], "session expired");
        cfg.conversations.entry("s1".into()).or_default().dismissed_suggestions.insert(RULE_P4.into(), crate::config::Dismissal { level: 1, at: 150 });
        assert!(compute(&Inputs { config: &cfg, contexts: &none, exchanges: &[], vcs_errors: &errs, resumes: &HashMap::new(), proposals: &HashMap::new() }).is_empty());
        let later = vec![("s1".to_string(), crate::vcs::changelist::VcsError { message: "x".into(), at: 200 })];
        assert_eq!(compute(&Inputs { config: &cfg, contexts: &none, exchanges: &[], vcs_errors: &later, resumes: &HashMap::new(), proposals: &HashMap::new() }).len(), 1);
    }

    #[test]
    fn checks_proposed_until_the_project_decides() {
        use crate::checks::{Check, ProjectChecks, Proposal};
        let item = Check { command: "npm test".into(), patterns: vec!["*.ts".into()], ..Default::default() };
        let proposal = Proposal { root: "/p".into(), items: vec![item.clone()], ..Default::default() };
        let proposals = HashMap::from([("a".to_string(), proposal.clone()), ("b".to_string(), proposal)]);
        let got = |checks: ProjectChecks| {
            let mut cfg = Config::default();
            cfg.projects.insert("-p".into(), crate::config::ProjectPrefs { checks, ..Default::default() });
            compute(&Inputs { config: &cfg, contexts: &HashMap::new(), exchanges: &[], vcs_errors: &[], resumes: &HashMap::new(), proposals: &proposals })
        };
        let shown = got(ProjectChecks::default());
        assert_eq!(shown.iter().map(|s| s.session_id.as_str()).collect::<Vec<_>>(), ["a", "b"]);
        assert_eq!(shown[0].data, json!({"projectKey": "-p", "items": [{"command": "npm test", "dir": "", "patterns": ["*.ts"], "validated": false}]}));
        // « Activer » ou « Ignorer » valent pour toutes les conversations du projet.
        assert!(got(ProjectChecks { enabled: true, items: vec![item], ..Default::default() }).is_empty());
        assert!(got(ProjectChecks { dismissed: true, ..Default::default() }).is_empty());
    }

    #[test]
    fn checks_drift_shown_until_answered() {
        use crate::checks::{drift::Drift, drift::Kind, Check, ProjectChecks, Proposal};
        let check = |command: &str, body: &str| Check { command: command.into(), validated: true, scripts: [("test".to_string(), body.to_string())].into(), ..Default::default() };
        let (old, now) = (check("npm test", "a"), check("npm test", "b"));
        let changed = Drift { kind: Kind::Changed, key: "changed".into(), before: Some(old.clone()), after: Some(now.clone()) };
        let drifts = vec![changed, Drift::new(check("npm run lint", "c"))];
        let got = |checks: ProjectChecks, asked: bool, disabled: bool| {
            let mut cfg = Config::default();
            if disabled {
                cfg.suggestions.disabled.push(RULE_CHECKS.into());
            }
            cfg.projects.insert("-p".into(), crate::config::ProjectPrefs { checks, ..Default::default() });
            let proposals = HashMap::from([("a".to_string(), Proposal { root: "/p".into(), drifts: drifts.clone(), asked, ..Default::default() })]);
            let list = compute(&Inputs { config: &cfg, contexts: &HashMap::new(), exchanges: &[], vcs_errors: &[], resumes: &HashMap::new(), proposals: &proposals });
            assert!(list.iter().all(|s| s.rule == RULE_CHECKS_DRIFT));
            list.first().map_or(0, |s| s.data["drifts"].as_array().unwrap().len())
        };
        let on = |items: Vec<Check>, refused: &[&str]| ProjectChecks { enabled: true, items, refused: refused.iter().map(|r| r.to_string()).collect(), ..Default::default() };
        assert_eq!(got(on(vec![old.clone()], &[]), false, false), 2);
        assert_eq!(got(on(vec![old.clone()], &["changed"]), false, false), 1);
        // Règle coupée : une commande suspendue reste signalée.
        assert_eq!(got(on(vec![old.clone()], &[]), false, true), 1);
        // Validé de nouveau, et commande ajoutée.
        assert_eq!(got(on(vec![now, check("npm run lint", "c")], &[]), false, false), 0);
        // Cherché par Claude dans un projet sans réglage.
        assert_eq!(got(ProjectChecks::default(), false, false), 0);
        assert_eq!(got(ProjectChecks::default(), true, true), 1);
    }

    fn cold_suggestions(cfg: &Config, ctxs: &HashMap<String, ContextInfo>, resumes: &HashMap<String, Resume>) -> Vec<Suggestion> {
        compute(&Inputs { config: cfg, contexts: ctxs, exchanges: &[], vcs_errors: &[], resumes, proposals: &HashMap::new() }).into_iter().filter(|s| s.rule == RULE_COLD_RESUME).collect()
    }

    #[test]
    fn cold_resume_decision() {
        const MIN: u64 = 60_000;
        let r = |idle: u64, ttl: u64, tokens: u64| Resume { at: 1_000 * MIN + idle, reply_at: 1_000 * MIN, ttl_ms: ttl, tokens, window: None };
        let five = crate::conversation::CACHE_TTL_5M_MS;
        let hour = crate::conversation::CACHE_TTL_1H_MS;
        // Cache de 5 minutes : expiré au-delà (strictement), contexte au-dessus du seuil (strictement).
        assert!(!r(5 * MIN, five, 100_000).is_cold(60_000));
        assert!(r(5 * MIN + 1, five, 100_000).is_cold(60_000));
        assert!(!r(10 * MIN, five, 60_000).is_cold(60_000));
        // Cache d'une heure : encore chaud après 30 minutes.
        assert!(!r(30 * MIN, hour, 100_000).is_cold(60_000));
        assert!(r(61 * MIN, hour, 100_000).is_cold(60_000));
    }

    #[test]
    fn resume_reads_the_transcript_meta() {
        use crate::conversation::{Meta, Usage, CACHE_TTL_5M_MS};
        assert_eq!(Resume::from_meta(&Meta::default(), 10), None);
        let meta = Meta {
            usage: Some(Usage { input_tokens: 5, cache_creation_input_tokens: 1_000, cache_read_input_tokens: 90_000, output_tokens: 7 }),
            usage_at: Some(3),
            ..Default::default()
        };
        assert_eq!(Resume::from_meta(&meta, 10), Some(Resume { at: 10, reply_at: 3, ttl_ms: CACHE_TTL_5M_MS, tokens: 91_005, window: None }));
    }

    #[test]
    fn cold_resume_suggests_hand_off_until_next_reply() {
        let hour = 60 * 60_000;
        let mut cfg = Config::default();
        let resumes: HashMap<String, Resume> = [
            ("cold".to_string(), Resume { at: 2 * hour, reply_at: hour - 1, ttl_ms: 5 * 60_000, tokens: 144_000, window: None }),
            ("small".to_string(), Resume { at: 2 * hour, reply_at: hour - 1, ttl_ms: 5 * 60_000, tokens: 20_000, window: None }),
            ("warm".to_string(), Resume { at: 2 * hour, reply_at: 2 * hour - 60_000, ttl_ms: 5 * 60_000, tokens: 144_000, window: None }),
        ]
        .into();
        let none = HashMap::new();
        assert_eq!(
            cold_suggestions(&cfg, &none, &resumes),
            vec![Suggestion {
                rule: RULE_COLD_RESUME,
                session_id: "cold".into(),
                key: RULE_COLD_RESUME.into(),
                level: 1,
                since: Some(hour - 1),
                data: json!({"tokens": 144_000, "idleMs": hour + 1}),
            }]
        );
        // Seuil partagé avec l'alerte avant envoi, en % de la fenêtre (200 k faute de mieux).
        cfg.suggestions.cache_alert_percent = 5;
        assert_eq!(cold_suggestions(&cfg, &none, &resumes).len(), 2);
        cfg.suggestions.cache_alert_percent = 95;
        assert!(cold_suggestions(&cfg, &none, &resumes).is_empty());
        cfg.suggestions.cache_alert_percent = crate::config::DEFAULT_CACHE_ALERT_PERCENT;
        // Fenêtre du modèle (1 M) : 144 k ne fait que 14 %.
        let mut big = resumes.clone();
        big.get_mut("cold").unwrap().window = Some(1_000_000);
        assert!(cold_suggestions(&cfg, &none, &big).is_empty());
        // La fenêtre relevée par la ligne d'état prime (400 k : 36 %).
        let mut measured = ctx("cold", 70.0, hour - 10);
        measured.context_window_size = Some(400_000);
        assert_eq!(cold_suggestions(&cfg, &contexts(&[measured]), &big).len(), 1);
        // Contexte relevé avant la reprise : la suggestion reste ; après (nouvelle réponse) : elle disparaît.
        assert_eq!(cold_suggestions(&cfg, &contexts(&[ctx("cold", 70.0, hour - 10)]), &resumes).len(), 1);
        assert!(cold_suggestions(&cfg, &contexts(&[ctx("cold", 71.0, 2 * hour)]), &resumes).is_empty());
        // « Ignorer » : vaut jusqu'à une nouvelle réponse, même après une autre reprise (sortie de veille).
        dismiss(&mut cfg, "cold", RULE_COLD_RESUME, 1, 2 * hour + 5);
        assert!(cold_suggestions(&cfg, &none, &resumes).is_empty());
        let mut later = resumes.clone();
        later.get_mut("cold").unwrap().at = 3 * hour;
        assert!(cold_suggestions(&cfg, &none, &later).is_empty());
        later.get_mut("cold").unwrap().reply_at = 2 * hour + 10;
        assert_eq!(cold_suggestions(&cfg, &none, &later).len(), 1);
        // Règle « cache expiré » coupée, ou « Ne plus prévenir » pour la conversation.
        cfg.suggestions.disabled.push(RULE_CACHE.into());
        assert!(cold_suggestions(&cfg, &none, &later).is_empty());
        cfg.suggestions.disabled.clear();
        dismiss(&mut cfg, "cold", RULE_CACHE, 0, 1);
        assert!(cold_suggestions(&cfg, &none, &later).is_empty());
        cfg.conversations.get_mut("cold").unwrap().dismissed_suggestions.remove(RULE_CACHE);
        assert_eq!(cold_suggestions(&cfg, &none, &later).len(), 1);
        // Conversation archivée.
        cfg.archives.push(ArchiveEntry { session_id: "cold".into(), ..Default::default() });
        assert!(cold_suggestions(&cfg, &none, &later).is_empty());
    }
}

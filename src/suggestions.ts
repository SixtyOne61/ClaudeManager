// Suggestions de bonnes pratiques (voir GLOSSARY.md, « Suggestion », et src-tauri/src/suggestions.rs).
// Le backend détecte les situations (règles pures, testées côté Rust) et émet, à chaque
// changement, le contexte de chaque conversation et les suggestions à afficher. L'interface
// les montre (icône 💡 dans la barre latérale, bandeau dans l'onglet de la conversation) ;
// l'action ne part que sur un clic de l'utilisateur.
//
// - useSuggestions()                  contexte et suggestions (composants React)
// - getSuggestions()                  idem, hors React
// - suggestionsOf(snap, id)           suggestions d'une conversation
// - hasSuggestion(snap, ids)          au moins une suggestion parmi ces conversations
// - SUGGESTION_RULES                  présentation de chaque règle : texte, action, réglage
// - dismissSuggestion(cfg, s)         « Ignorer » (jusqu'au palier suivant), à enregistrer
// - hubSuggestionData(s)              données de la règle « hub » (deux conversations qui ont échangé)
// - checksProposal(s)               données de la règle « checks » (vérifications trouvées)
// - checksDrifts(s)                 données de la règle « checks_drift » (écarts avec la liste validée)
// - noteTyping(id, cfg, cold)         frappe : bandeau « cache expiré » s'il n'est pas déjà venu
// - dismissLocal                      bandeau de frappe retiré (hand off, Ignorer)
// - forgetLocal                       conversation fermée : bandeau retiré, conversation oubliée
// - noteReply(id, at)                 nouvelle réponse : le bandeau de frappe n'a plus lieu d'être
// - cacheBannerSeen(id, replyAt)      bandeau « cache expiré » déjà vu pour cette pause
// - suggestionSettings(cfg)           réglages
// - setRuleEnabled / setContextThreshold   modification des réglages
// - cacheAlertThreshold(cfg, id)      règle « cache expiré » : seuil (%) de l'alerte avant envoi, ou null
// - muteCacheAlert(cfg, id)           « Ne plus prévenir pour cette conversation »
//
// Ajouter une règle : la détection dans suggestions.rs (`RULES`), puis sa présentation ici
// dans SUGGESTION_RULES. Exception : le bandeau « cache expiré » vient aussi à la première
// frappe, côté interface (voir plus bas), et s'ajoute alors aux suggestions du backend. Une règle sans bandeau (fenêtre au moment d'une action, comme le
// worktree à la troisième conversation) peut n'y déclarer que son libellé de réglage.

import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { CheckDrift, Config, ProjectCheck, SuggestionSettings } from "./api";
import { setProjectChecks } from "./checks";
import { CACHE_ALERT_PERCENT_MAX, CACHE_ALERT_PERCENT_MIN } from "./cacheWarning";
import rules from "./sharedRules.json";
import { t } from "./i18n";
import { formatDuration } from "./format";
import { clampInt } from "./util";

/** Évènement émis par le backend (charge utile : SuggestionsSnapshot). */
const EVT_SUGGESTIONS = "suggestions";

/** Dernier remplissage connu du contexte d'une conversation (voir context.rs). */
export interface ContextInfo {
  sessionId: string;
  /** Part du contexte utilisée, de 0 à 100. */
  usedPercentage: number;
  /** Taille de la fenêtre de contexte (tokens) appliquée par Claude Code, si connue. */
  contextWindowSize?: number;
  /** Jetons d'entrée de la réponse sur laquelle porte `usedPercentage`, si relevés. Depuis
   *  Claude Code 2.1.33x, ce pourcentage est compté sur la fenêtre d'auto-compact (voir
   *  src/contextFill.ts). */
  tokens?: number;
  /** Dernière mise à jour (ms depuis 1970). */
  at: number;
  /** Début du remplissage en cours : dernière baisse nette (`/compact`). */
  since: number;
}

/** Une suggestion pour une conversation. */
export interface Suggestion {
  /** Identifiant de la règle (clé de SUGGESTION_RULES). */
  rule: string;
  sessionId: string;
  /** Clé sous laquelle « Ignorer » est enregistré. */
  key: string;
  /** Palier courant : « Ignorer » masque la suggestion jusqu'à un palier plus élevé. */
  level: number;
  /** Début de la situation (ms), ou null. */
  since: number | null;
  /** Précisions propres à la règle (pourcentage…). */
  data: Record<string, unknown>;
}

interface Payload {
  contexts: ContextInfo[];
  suggestions: Suggestion[];
}

/** Contexte et suggestions, indexés par conversation. */
interface SuggestionsSnapshot {
  contexts: ReadonlyMap<string, ContextInfo>;
  bySession: ReadonlyMap<string, readonly Suggestion[]>;
}

/** Contexte rempli à N % (donnée `percent` de la règle « context »). */
const percentOf = (s: Suggestion) => Math.round(Number(s.data.percent ?? s.level));

/** Ce dont un texte de bandeau peut avoir besoin en plus de la suggestion. */
interface SuggestionTextContext {
  /** Titre d'une conversation (projet ou archives), null si inconnue. */
  titleOf: (id: string) => string | null;
}

interface SuggestionRuleUi {
  /** Libellé dans les réglages (lu dans la langue courante). */
  readonly label: string;
  /** Explication dans les réglages (lue dans la langue courante). */
  readonly description: string;
  /** Texte du bandeau (absent : règle sans bandeau). */
  text?: (s: Suggestion, ctx: SuggestionTextContext) => string;
  /** Info-bulle de l'icône 💡. */
  hint?: (s: Suggestion) => string;
  /** Bouton d'action du bandeau (libellé fixe ou selon la suggestion) ; le gestionnaire est
   *  fourni par la vue (voir SuggestionBanners). */
  action?: { id: string; label: (s: Suggestion) => string };
  /** Explication de « Ignorer » (info-bulle, lue dans la langue courante). */
  readonly dismissHint?: string;
  /** Absente des réglages : commandée par le réglage d'une autre règle. */
  readonly inSettings?: false;
}

/** Règle « Troisième conversation dans le même dossier » (fenêtre à la création, sans bandeau). */
export const RULE_WORKTREE = "worktree";

/** Identifiant de l'action « Hand off » (règle « Contexte rempli »). */
export const ACTION_HAND_OFF = "handoff";

/** Règle « Perforce » : la changelist de conversation n'a pas pu ouvrir un fichier (voir
 *  src-tauri/src/vcs/changelist.rs). Donnée `message` : texte brut de p4. */
const RULE_P4 = "p4";

/** Règle « Cache expiré sur une grosse conversation » : le cache a probablement expiré et le
 *  contexte dépasse `cacheAlertPercent` %. Son seul réglage commande le bandeau RULE_COLD_RESUME
 *  (à la reprise, ou à la première frappe) et, s'il n'a pas été vu, la carte avant l'envoi. */
export const RULE_CACHE = "cache";

/** Bandeau de la règle « cache expiré » : à la reprise (`claude --resume`, détecté par
 *  suggestions.rs) ou à la première frappe (ici, noteTyping). Données : `tokens` (contexte),
 *  `idleMs` (pause depuis la dernière réponse). « Ignorer » vaut jusqu'à la réponse suivante. */
const RULE_COLD_RESUME = "cold_resume";

/** Règle « Conversations qui ont échangé » : les regrouper dans un hub. */
const RULE_HUB = "hub";
/** Identifiant de l'action « Créer un hub » / « Ajouter au hub » (règle « hub »). */
export const ACTION_HUB = "hub";

/** Données de la règle « hub » (voir `detect_hub` dans suggestions.rs). */
interface HubSuggestionData {
  /** L'autre conversation. */
  other: string;
  /** Expéditeur du premier message (futur coordinateur d'un nouveau hub). */
  from: string;
  /** Destinataire du premier message (futur exécutant). */
  to: string;
  /** Hub où l'une des deux est déjà (null : en créer un). */
  hubId: string | null;
  hubName: string | null;
  /** Conversation qui rejoindrait ce hub. */
  joiner: string | null;
  /** Hub que `joiner` quitterait (une conversation est dans un hub au plus). */
  leaves: string | null;
}

export function hubSuggestionData(s: Suggestion): HubSuggestionData {
  const str = (k: string) => (typeof s.data[k] === "string" ? (s.data[k] as string) : null);
  return { other: str("other") ?? "", from: str("from") ?? "", to: str("to") ?? "", hubId: str("hubId"), hubName: str("hubName"), joiner: str("joiner"), leaves: str("leaves") };
}

/** Règle « Vérifications du projet » : commandes trouvées, à lancer en fin de tour. Son bandeau, à
 *  cases, est à part (components/ChecksProposal.tsx). */
export const RULE_CHECKS = "checks";

/** Données de la règle « checks » (voir `detect_checks` dans suggestions.rs). */
export function checksProposal(s: Suggestion): { projectKey: string; items: ProjectCheck[] } {
  return { projectKey: String(s.data.projectKey ?? ""), items: Array.isArray(s.data.items) ? (s.data.items as ProjectCheck[]) : [] };
}

/** Écarts entre les vérifications validées et le projet. Bandeau à part
 *  (components/ChecksDrift.tsx), qui enregistre lui-même les refus. */
export const RULE_CHECKS_DRIFT = "checks_drift";

/** Données de la règle « checks_drift » ; `asked` : trouvées par Claude, à la demande de l'utilisateur. */
export function checksDrifts(s: Suggestion): { projectKey: string; drifts: CheckDrift[]; asked: boolean } {
  return { projectKey: String(s.data.projectKey ?? ""), drifts: Array.isArray(s.data.drifts) ? (s.data.drifts as CheckDrift[]) : [], asked: s.data.asked === true };
}

/** Texte du bandeau de la règle « hub ». */
function hubText(s: Suggestion, ctx: SuggestionTextContext): string {
  const d = hubSuggestionData(s);
  const other = ctx.titleOf(d.other) ?? t("suggestions.hub.otherConversation");
  if (!d.hubId) return t("suggestions.hub.textNewHub", { other });
  const vars = { other, hub: d.hubName, leaves: d.leaves };
  if (d.joiner === s.sessionId) return t(d.leaves ? "suggestions.hub.textJoinLeaving" : "suggestions.hub.textJoin", vars);
  return t(d.leaves ? "suggestions.hub.textAddLeaving" : "suggestions.hub.textAdd", vars);
}

/** Contexte en milliers de jetons (donnée `tokens` de la règle « reprise sans cache »). */
const kTokens = (s: Suggestion) => Math.round(Number(s.data.tokens ?? 0) / 1000);

/** Présentation de chaque règle, par identifiant (le même que dans suggestions.rs). Les
 *  textes sont des accesseurs : lus dans la langue courante à chaque accès. */
export const SUGGESTION_RULES: Record<string, SuggestionRuleUi> = {
  context: {
    get label() {
      return t("suggestions.context.label");
    },
    get description() {
      return t("suggestions.context.description");
    },
    text: (s) => t("suggestions.context.text", { percent: percentOf(s) }),
    hint: (s) => t("suggestions.context.hint", { percent: percentOf(s) }),
    action: { id: ACTION_HAND_OFF, label: () => t("suggestions.action.handOff") },
  },
  [RULE_HUB]: {
    get label() {
      return t("suggestions.hub.label");
    },
    get description() {
      return t("suggestions.hub.description");
    },
    text: hubText,
    hint: () => t("suggestions.hub.hint"),
    action: {
      id: ACTION_HUB,
      label: (s) =>
        !hubSuggestionData(s).hubId
          ? t("suggestions.hub.createHub")
          : hubSuggestionData(s).joiner === s.sessionId
            ? t("suggestions.hub.joinHub")
            : t("suggestions.hub.addToHub"),
    },
    get dismissHint() {
      return t("suggestions.hub.dismissHint");
    },
  },
  [RULE_P4]: {
    get label() {
      return t("suggestions.p4.label");
    },
    get description() {
      return t("suggestions.p4.description");
    },
    text: (s) => t("suggestions.p4.text", { message: String(s.data.message ?? "") }),
    hint: () => t("suggestions.p4.hint"),
    get dismissHint() {
      return t("suggestions.p4.dismissHint");
    },
  },
  // Réglage du bandeau RULE_COLD_RESUME et de la carte avant l'envoi (ConversationInput).
  [RULE_CACHE]: {
    get label() {
      return t("suggestions.cache.label");
    },
    get description() {
      return t("suggestions.cache.description");
    },
  },
  // Bandeau de RULE_CACHE (réglage commun) : à la reprise ou à la première frappe.
  [RULE_COLD_RESUME]: {
    inSettings: false,
    get label() {
      return t("suggestions.coldResume.label");
    },
    get description() {
      return t("suggestions.coldResume.description");
    },
    text: (s) => t("suggestions.coldResume.text", { age: formatDuration(Number(s.data.idleMs ?? 0)), tokens: kTokens(s) }),
    hint: (s) => t("suggestions.coldResume.hint", { tokens: kTokens(s) }),
    action: { id: ACTION_HAND_OFF, label: () => t("suggestions.action.handOff") },
    get dismissHint() {
      return t("suggestions.coldResume.dismissHint");
    },
  },
  [RULE_CHECKS]: {
    get label() {
      return t("suggestions.checks.label");
    },
    get description() {
      return t("suggestions.checks.description");
    },
    hint: (s) => t("suggestions.checks.hint", { count: checksProposal(s).items.length }),
    get dismissHint() {
      return t("suggestions.checks.dismissHint");
    },
  },
  // Pas de réglage : une commande suspendue doit être signalée.
  [RULE_CHECKS_DRIFT]: {
    inSettings: false,
    get label() {
      return t("checks.drift.label");
    },
    get description() {
      return t("checks.drift.applyHint");
    },
  },
  // Sans bandeau : fenêtre à la création d'une conversation (App.tsx, `newConversation`).
  [RULE_WORKTREE]: {
    get label() {
      return t("suggestions.worktree.label");
    },
    get description() {
      return t("suggestions.worktree.description");
    },
  },
};

/** Bornes du seuil (partagées avec suggestions.rs). */
export const CONTEXT_THRESHOLD_MIN = rules.contextThreshold.min;
export const CONTEXT_THRESHOLD_MAX = rules.contextThreshold.max;

export function suggestionSettings(cfg: Config): SuggestionSettings {
  return cfg.suggestions;
}

export function setCacheAlertPercent(cfg: Config, pct: number): Config {
  return { ...cfg, suggestions: { ...suggestionSettings(cfg), cacheAlertPercent: clampInt(pct, CACHE_ALERT_PERCENT_MIN, CACHE_ALERT_PERCENT_MAX) } };
}

/** Seuil (% du contexte) de l'alerte « cache expiré » pour une conversation ; null si la règle est
 *  coupée ou si l'utilisateur a demandé de ne plus prévenir pour cette conversation. */
export function cacheAlertThreshold(cfg: Config, sessionId: string): number | null {
  if (!isRuleEnabled(cfg, RULE_CACHE)) return null;
  if (cfg.conversations[sessionId]?.dismissedSuggestions?.[RULE_CACHE]) return null;
  return suggestionSettings(cfg).cacheAlertPercent;
}

/** « Ne plus prévenir pour cette conversation » : enregistré comme une suggestion ignorée
 *  (conservé à l'archivage, comme les autres préférences de la conversation). */
export function muteCacheAlert(cfg: Config, sessionId: string, at = Date.now()): Config {
  return dismissSuggestion(cfg, { rule: RULE_CACHE, sessionId, key: RULE_CACHE, level: 0, since: null, data: {} }, at);
}

export function isRuleEnabled(cfg: Config, rule: string): boolean {
  return !suggestionSettings(cfg).disabled.includes(rule);
}

export function setRuleEnabled(cfg: Config, rule: string, enabled: boolean): Config {
  const s = suggestionSettings(cfg);
  const disabled = s.disabled.filter((r) => r !== rule);
  return { ...cfg, suggestions: { ...s, disabled: enabled ? disabled : [...disabled, rule] } };
}

export function setContextThreshold(cfg: Config, pct: number): Config {
  return { ...cfg, suggestions: { ...suggestionSettings(cfg), contextThreshold: clampInt(pct, CONTEXT_THRESHOLD_MIN, CONTEXT_THRESHOLD_MAX) } };
}

/**
 * « Ignorer » : la suggestion est masquée pour cette conversation jusqu'au palier suivant.
 * Règle « hub » : pour la paire, définitivement, donc aussi dans l'autre conversation.
 * Règle « checks » : pour le projet, définitivement.
 */
export function dismissSuggestion(cfg: Config, s: Suggestion, at = Date.now()): Config {
  if (s.rule === RULE_CHECKS) return setProjectChecks(cfg, checksProposal(s).projectKey, { dismissed: true });
  const one = (c: Config, sessionId: string, key: string): Config => {
    const prefs = c.conversations[sessionId] ?? {};
    return {
      ...c,
      conversations: {
        ...c.conversations,
        [sessionId]: { ...prefs, dismissedSuggestions: { ...prefs.dismissedSuggestions, [key]: { level: s.level, at } } },
      },
    };
  };
  const next = one(cfg, s.sessionId, s.key);
  const other = s.rule === RULE_HUB ? hubSuggestionData(s).other : "";
  return other ? one(next, other, `${RULE_HUB}:${s.sessionId}`) : next;
}

const EMPTY: readonly Suggestion[] = [];
let store: SuggestionsSnapshot = { contexts: new Map(), bySession: new Map() };
const listeners = new Set<() => void>();
let started = false;
/** Dernière émission du backend. */
let backend: Payload = { contexts: [], suggestions: [] };

function set(p: Payload) {
  // Même contenu qu'avant (le backend réémet à chaque recalcul) : rien ne se redessine.
  if (JSON.stringify(p) === JSON.stringify(backend)) return;
  backend = p;
  rebuild();
}

/** Reconstruit l'instantané : suggestions du backend, plus les bandeaux de frappe. */
function rebuild() {
  const p = backend;
  const bySession = new Map<string, Suggestion[]>();
  for (const s of p.suggestions) if (s.rule === RULE_COLD_RESUME) markSeen(s.sessionId, s.since ?? 0);
  for (const s of [...p.suggestions, ...typed.values()]) {
    const list = bySession.get(s.sessionId);
    if (list) list.push(s);
    else bySession.set(s.sessionId, [s]);
  }
  store = { contexts: new Map(p.contexts.map((c) => [c.sessionId, c])), bySession };
  listeners.forEach((f) => f());
}

function ensureStarted() {
  if (started) return;
  started = true;
  let received = false;
  listen<Payload>(EVT_SUGGESTIONS, (e) => {
    received = true;
    set(e.payload);
  });
  // État initial (une émission arrivée entre-temps est plus récente).
  invoke<Payload>("suggestions_list")
    .then((p) => !received && p && set(p))
    .catch(() => {});
}

function subscribe(f: () => void) {
  ensureStarted();
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

/** Contexte et suggestions ; le composant se redessine à chaque changement. */
export function useSuggestions(): SuggestionsSnapshot {
  return useSyncExternalStore(subscribe, () => store);
}

/** Contexte et suggestions (hors React). */
export function getSuggestions(): SuggestionsSnapshot {
  ensureStarted();
  return store;
}

/** Suggestions d'une conversation (vide si aucune). */
export function suggestionsOf(snap: SuggestionsSnapshot, sessionId: string): readonly Suggestion[] {
  return snap.bySession.get(sessionId) ?? EMPTY;
}

/** Au moins une suggestion parmi ces conversations (projet, catégorie). */
export function hasSuggestion(snap: SuggestionsSnapshot, ids: Iterable<string>): boolean {
  for (const id of ids) if (snap.bySession.has(id)) return true;
  return false;
}

// Le backend le montre à la reprise d'une conversation (`claude --resume`). Une conversation
// restée ouverte n'est pas reprise : à la première frappe après l'expiration du cache, le même
// bandeau (règle RULE_COLD_RESUME) est ajouté ici, s'il n'est pas déjà venu pour cette pause.
// « Ignorer » est enregistré comme pour celui du backend (jusqu'à la réponse suivante). La carte
// avant l'envoi ne vient que si aucun bandeau n'a été vu pour cette pause (cacheBannerSeen).

/** Bandeau ajouté à la frappe, par conversation. */
const typed = new Map<string, Suggestion>();
/** Dernière réponse (ms) pour laquelle le bandeau a été montré ou ignoré, par conversation. */
const seen = new Map<string, number>();

function markSeen(sessionId: string, replyAt: number) {
  if ((seen.get(sessionId) ?? -1) < replyAt) seen.set(sessionId, replyAt);
}

/** Cache expiré sur un gros contexte, vu à la frappe (voir cacheWarningTokens). */
export interface ColdInfo {
  /** Contexte qui sera relu sans cache, en jetons. */
  tokens: number;
  /** Dernière réponse (ms). */
  replyAt: number;
}

/** Frappe de l'utilisateur dans une conversation (terminal intégré ou zone de saisie) ; `cold` :
 *  cache expiré sur un contexte au-dessus du seuil (null sinon, ou règle coupée / muette). */
export function noteTyping(sessionId: string, cfg: Config, cold: ColdInfo | null, now = Date.now()) {
  if (!cold || !isRuleEnabled(cfg, RULE_CACHE)) return;
  // Déjà ignoré depuis la dernière réponse (ici ou à la reprise) : vu, rien de plus.
  const d = cfg.conversations[sessionId]?.dismissedSuggestions?.[RULE_COLD_RESUME];
  if (d && d.at >= cold.replyAt) markSeen(sessionId, cold.replyAt);
  if (cacheBannerSeen(sessionId, cold.replyAt)) return;
  markSeen(sessionId, cold.replyAt);
  typed.set(sessionId, {
    rule: RULE_COLD_RESUME,
    sessionId,
    key: RULE_COLD_RESUME,
    level: 1,
    since: cold.replyAt,
    data: { tokens: cold.tokens, idleMs: now - cold.replyAt },
  });
  rebuild();
}

/** Le bandeau « cache expiré » a déjà été montré (ou ignoré) depuis la réponse `replyAt`. */
export function cacheBannerSeen(sessionId: string, replyAt: number): boolean {
  return (seen.get(sessionId) ?? -1) >= replyAt;
}

/** Hand off lancé ou « Ignorer » : le bandeau de frappe disparaît. */
export function dismissLocal(sessionId: string) {
  if (typed.delete(sessionId)) rebuild();
}

/** Conversation fermée : son bandeau de frappe disparaît et elle est oubliée. */
export function forgetLocal(sessionId: string) {
  seen.delete(sessionId);
  dismissLocal(sessionId);
}

/** Nouvelle réponse : le prix est payé, le cache est chaud ; le bandeau de frappe disparaît. */
export function noteReply(sessionId: string, replyAt: number | null) {
  const s = typed.get(sessionId);
  if (s && replyAt != null && replyAt > (s.since ?? 0)) dismissLocal(sessionId);
}

/** Info-bulle de l'icône 💡 d'une conversation. */
export function suggestionHint(list: readonly Suggestion[]): string {
  return list.map((s) => SUGGESTION_RULES[s.rule]?.hint?.(s) ?? SUGGESTION_RULES[s.rule]?.label ?? t("suggestions.fallbackHint")).join("\n");
}

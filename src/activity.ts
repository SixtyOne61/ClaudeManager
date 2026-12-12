// État des conversations (voir src-tauri/src/activity.rs et GLOSSARY.md, « État »).
// Les hooks de Claude Code écrivent l'état brut (running / waiting + kind), le backend
// l'émet ici ; l'interface l'affiche selon quatre états :
// - en cours        l'agent travaille (vert qui pulse) ;
// - action requise  une permission ou une question attend (orange), ou une erreur d'API a
//                   interrompu le tour (rouge, comptée avec les actions requises) ;
// - à toi           l'agent a fini son tour et attend le prochain message (bleu discret) ;
// - fermée          aucun terminal intégré ne tourne (pas de pastille).
//
// - useActivities()               états de toutes les conversations (composants React)
// - getActivity(id)               état actuel d'une conversation (null = fermée)
// - subscribeActivity(id, f)      appelé à chaque changement d'état de cette conversation
// - activityDisplay(a)            "running" | "action" | "yours" | "closed", pour l'affichage
// - isAwaitingPermission(a)       l'agent attend une permission ou la réponse à une question
//                                 (pour faire remonter le terminal, ticket 05)
// - setActivityHidden(id, h)      conversation affichée comme fermée alors que son terminal
//                                 tourne encore (analyse de fin de conversation, src/modules/skills/analysis.ts) :
//                                 masquée de useActivities/getActivities, pas de getActivity
//                                 ni subscribeActivity
// - onActivityChange(f)           appelé à chaque changement d'état, avec l'état d'avant
//                                 (notifications système, src/notifications.ts)

import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { t } from "./i18n";
import type { PermissionRequest } from "./permissionPrompt";

export type ActivityState = "running" | "waiting" | "ended";

/** Raison précise de l'état (évènement de hook d'origine résumé). */
export type ActivityKind =
  | "prompt" // message envoyé
  | "tool" // outil en cours
  | "permission" // demande de permission
  | "question" // question posée à l'utilisateur (AskUserQuestion, formulaire MCP)
  | "turn" // fin de tour
  | "error" // tour interrompu par une erreur d'API
  | "start" // conversation lancée ou reprise
  | "end"; // session terminée

export interface Activity {
  sessionId: string;
  state: ActivityState;
  kind: ActivityKind;
  /** Évènement de hook (`PreToolUse`, `Notification`…) ou `Launch`. */
  event: string;
  /** Type de notification, nom de l'outil, type d'erreur ou raison de fin. */
  detail?: string | null;
  /** Millisecondes depuis 1970. */
  at: number;
  /** Demande de permission en attente (outil et paramètres), pour la carte de permission (ADR 0008). */
  request?: PermissionRequest | null;
  /** Travail lancé en arrière-plan pendant ce tour (ou le dernier) : en fin de tour, l'agent
   *  attend ce travail, pas le prochain message ; l'onglet n'est pas mis en veille (src/sleep.ts). */
  background?: boolean;
}

/** Fin de tour, mais l'agent attend un travail lancé en arrière-plan (il reviendra seul). */
export function awaitsBackground(a: Activity | null | undefined): boolean {
  return activityDisplay(a ?? null) === "yours" && a?.background === true;
}

/** Conversations dont le terminal intégré tourne (les autres sont fermées). */
let store: ReadonlyMap<string, Activity> = new Map();
/** Conversations affichées comme fermées (voir setActivityHidden). */
let hidden: ReadonlySet<string> = new Set();
/** `store` sans les conversations masquées : ce que l'interface affiche. */
let visible: ReadonlyMap<string, Activity> = store;
const listeners = new Set<() => void>();
const perSession = new Map<string, Set<(a: Activity | null) => void>>();
const changeListeners = new Set<(sessionId: string, prev: Activity | null, next: Activity | null) => void>();
let started = false;

function set(sessionId: string, a: Activity | null) {
  const prev = store.get(sessionId) ?? null;
  const next = new Map(store);
  if (a && a.state !== "ended") next.set(sessionId, a);
  else next.delete(sessionId);
  store = next;
  refreshVisible();
  listeners.forEach((f) => f());
  const now = a && a.state !== "ended" ? a : null;
  perSession.get(sessionId)?.forEach((f) => f(now));
  changeListeners.forEach((f) => f(sessionId, prev, now));
}

/**
 * Appelé à chaque changement d'état de n'importe quelle conversation, masquée comprise, avec
 * l'état d'avant (notifications système, src/notifications.ts). Renvoie le désabonnement.
 */
export function onActivityChange(f: (sessionId: string, prev: Activity | null, next: Activity | null) => void): () => void {
  ensureStarted();
  changeListeners.add(f);
  return () => {
    changeListeners.delete(f);
  };
}

function refreshVisible() {
  visible = hidden.size === 0 ? store : new Map([...store].filter(([id]) => !hidden.has(id)));
}

/** Affiche la conversation comme fermée (ou de nouveau selon son état), terminal ou pas. */
export function setActivityHidden(sessionId: string, hide: boolean) {
  if (hidden.has(sessionId) === hide) return;
  const next = new Set(hidden);
  if (hide) next.add(sessionId);
  else next.delete(sessionId);
  hidden = next;
  refreshVisible();
  listeners.forEach((f) => f());
}

function ensureStarted() {
  if (started) return;
  started = true;
  listen<{ sessionId: string; activity: Activity | null }>("conversation-activity", (e) => set(e.payload.sessionId, e.payload.activity));
  // État initial (rechargement de la fenêtre alors que des terminaux tournent).
  invoke<Activity[]>("activity_list")
    .then((list) => list.forEach((a) => !store.has(a.sessionId) && set(a.sessionId, a)))
    .catch(() => {});
}

function subscribeAll(f: () => void) {
  ensureStarted();
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

/** États de toutes les conversations actives ; le composant se redessine à chaque changement. */
export function useActivities(): ReadonlyMap<string, Activity> {
  return useSyncExternalStore(subscribeAll, () => visible);
}

/** État actuel d'une conversation ; null : fermée (pas de terminal intégré qui tourne). */
export function getActivity(sessionId: string): Activity | null {
  ensureStarted();
  return store.get(sessionId) ?? null;
}

/** Appelé à chaque changement d'état de la conversation. Renvoie la fonction de désabonnement. */
export function subscribeActivity(sessionId: string, f: (a: Activity | null) => void): () => void {
  ensureStarted();
  let subs = perSession.get(sessionId);
  if (!subs) perSession.set(sessionId, (subs = new Set()));
  subs.add(f);
  return () => {
    subs.delete(f);
    if (subs.size === 0) perSession.delete(sessionId);
  };
}

/** États de toutes les conversations actives (hors React). */
export function getActivities(): ReadonlyMap<string, Activity> {
  ensureStarted();
  return visible;
}

/**
 * Ce que fermer la conversation interromprait, ou null s'il n'y a rien à interrompre
 * (l'agent a fini son tour et attend simplement un message).
 */
export function interruptionWarning(a: Activity | null | undefined): string | null {
  if (a?.state === "running") return t("app.activity.warnRunning");
  if (isAwaitingPermission(a)) return t("app.activity.warnPermission");
  return null;
}

/** État affiché : en cours, action requise, à toi, fermée. */
export type ActivityDisplay = "running" | "action" | "yours" | "closed";

export function activityDisplay(a: Activity | null | undefined): ActivityDisplay {
  if (!a || a.state === "ended") return "closed";
  if (a.state === "running") return "running";
  // Permission, question ou erreur d'API : l'utilisateur doit intervenir.
  if (a.kind === "permission" || a.kind === "question" || a.kind === "error") return "action";
  // Fin de tour, lancement, notification d'inactivité : l'agent attend le prochain message.
  return "yours";
}

/** L'agent attend une permission ou la réponse à une question (pas une simple fin de tour). */
export function isAwaitingPermission(a: Activity | null | undefined): boolean {
  return a?.state === "waiting" && (a.kind === "permission" || a.kind === "question");
}

/**
 * L'agent travaille encore sur le dernier message : en cours, ou permission / question en
 * attente. Taper un message dans ce cas validerait l'option surlignée de la boîte (Entrée).
 */
export function isAgentBusy(a: Activity | null | undefined): boolean {
  return a?.state === "running" || isAwaitingPermission(a);
}

/** Libellé de l'état, pour les info-bulles. */
export function activityLabel(a: Activity | null | undefined): string {
  const d = activityDisplay(a);
  if (!a || d === "closed") return t("app.activity.closed");
  if (d === "running") return t("app.activity.running");
  if (d === "yours") return t("app.activity.yours");
  switch (a.kind) {
    case "permission":
      return t("app.activity.permission");
    case "question":
      return t("app.activity.question");
    default:
      return a.detail ? t("app.activity.errorDetail", { detail: a.detail }) : t("app.activity.error");
  }
}

/** Compteurs d'un projet ou d'une catégorie (« à toi » n'est pas compté). */
export interface ActivityCount {
  running: number;
  action: number;
}

/** Nombre de conversations en cours et avec une action requise parmi `ids`. */
export function countActivities(activities: ReadonlyMap<string, Activity>, ids: Iterable<string>): ActivityCount {
  let running = 0;
  let action = 0;
  for (const id of ids) {
    const d = activityDisplay(activities.get(id));
    if (d === "running") running++;
    else if (d === "action") action++;
  }
  return { running, action };
}

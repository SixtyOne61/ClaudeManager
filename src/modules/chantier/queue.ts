// File de tickets du Chantier (voir .scratch/file-chantier/spec.md, GLOSSARY.md « File » et
// ADR 0009) : calculs purs, sans React ni appel à l'app. La file d'un projet est une liste
// ordonnée de tickets que l'app lance l'un après l'autre une fois démarrée.
//
// - composer : newQueue, addTicket, toggleTicket, addLot, moveItem, removeItem, clearQueue, setQueueOptions
// - blockWarning(queue, index, lots)   blocages qui ne seront pas levés par la file
// - nextStep(queue, lots)              ce qu'il faut faire ensuite (lancer, sauter, s'arrêter…)
// - reduce(queue, event)               transitions (lancé, fini, échec, permission, limite…)
// - limitResumeAt(limits, now)         heure de reprise après la limite d'utilisation
// - activeReview(options, ctx)         review avant le commit, compte tenu du module Review
// - missingReviewer(review, agents)    reviewer spécialisé introuvable (Démarrer, avant une review)
//
// Le suivi d'un ticket lancé (état de sa conversation) est indépendant de la progression de la
// file : un ticket qui tourne encore quand on arrête la file finit quand même (réussi ou en
// échec), mais la file ne lance pas le suivant. Voir queueRunner.ts pour l'exécution.

import { reviewerAgentUsable, type Lot, type QueueOptions, type QueueReview, type ReviewerAgent, type Ticket, type UsageLimits, type VcsKind } from "../../api";
import { ticketNumber } from "./board";

/** Où en est un ticket de la file. */
type ItemState =
  | "waiting" // pas encore lancé
  | "running" // conversation lancée, ticket pas fini
  | "reviewing" // passé à `done`, review avant le commit en cours (ou non approuvée)
  | "done" // passé à `done` par sa conversation (commit fait si l'option est active)
  | "alreadyDone" // déjà fait (ou `wontfix`) à son tour : sauté
  | "skipped" // `ready-for-human` à son tour, option active : sauté
  | "failed"; // fini sans être passé à `done`, ou lancement / commit en échec

/** Raison d'une pause ou d'un arrêt de la file (texte : `chantier.queue.reason.<code>`). */
export type QueueReason =
  | { code: "user" }
  | { code: "restarted" }
  | { code: "limit" }
  /** Pas à pas : le ticket est fini, la file attend « Reprendre » pour lancer le suivant. */
  | { code: "step"; ticket: number }
  | { code: "blocked"; ticket: number; by: number[] }
  | { code: "missing"; ticket: number }
  | { code: "notDone"; ticket: number }
  /** Fin de tour, ligne `Status:` non comprise (ADR 0011) : `status`, sa valeur brute. */
  | { code: "unreadableStatus"; ticket: number; status: string }
  | { code: "waitingUser"; ticket: number }
  | { code: "turnError"; ticket: number }
  | { code: "closed"; ticket: number }
  | { code: "limitMenu"; ticket: number }
  | { code: "launchFailed"; ticket: number; error: string }
  | { code: "commitFailed"; ticket: number; error: string }
  /** Review avant le commit finie sans approbation (N itérations, ou interrompue). */
  | { code: "reviewNotApproved"; ticket: number }
  /** Permission ou question chez le reviewer ou l'auteur pendant la review. */
  | { code: "reviewWaitingUser"; ticket: number }
  /** Conversation du reviewer fermée pendant la review. */
  | { code: "reviewClosed"; ticket: number }
  /** Review impossible à lancer (autre raison qu'un reviewer introuvable). */
  | { code: "reviewFailed"; ticket: number; error: string }
  /** Reviewer spécialisé introuvable (agent supprimé). */
  | { code: "reviewerMissing"; agent: string };

/** Review d'un ticket de la file. */
interface ItemReview {
  /** Reviewer spécialisé ; null : reviewer de base. */
  agent: string | null;
  /** Conversation du reviewer. */
  reviewerId?: string;
  /** Itération en cours (à partir de 1) et maximum du module Review. */
  iteration: number;
  max: number;
  /** Issue de la boucle (absente : en cours). */
  outcome?: "approved" | "notApproved";
}

export interface QueueItem {
  /** Chemin relatif du ticket (identifiant dans la file). */
  ticket: string;
  /** Dossier du lot sous `.scratch/`. */
  lot: string;
  lotTitle: string;
  number: number;
  title: string;
  state: ItemState;
  /** Dernière conversation lancée par la file pour ce ticket. */
  sessionId?: string;
  /** Hash court du commit du ticket (null : rien à commiter). */
  commit?: string | null;
  /** Raison de l'échec. */
  reason?: QueueReason;
  /** Review avant le commit (état `reviewing`, puis gardée pour le message du commit). */
  review?: ItemReview;
}

export type QueueStatus =
  | { kind: "ready" }
  | { kind: "running" }
  | { kind: "paused"; reason: QueueReason }
  /** `until` : heure de reprise (ms) ; `known` : remise à zéro connue (sinon nouvel essai). */
  | { kind: "waitingLimit"; until: number; known: boolean }
  | { kind: "stopped"; reason: QueueReason }
  | { kind: "finished" };

export interface TicketQueue {
  items: QueueItem[];
  options: QueueOptions;
  status: QueueStatus;
  /** Pause ou Arrêter demandé pendant un ticket : appliqué quand il se termine. */
  then?: "pause" | "stop" | null;
}

export const DEFAULT_QUEUE_OPTIONS: QueueOptions = { commit: true, skipHuman: true, resumeAfterLimit: true, stepByStep: false, review: null };

/** Statut `ready-for-human` (comparaison sans tenir compte de la casse). */
const isForHuman = (tk: Ticket) => tk.status?.trim().toLowerCase() === "ready-for-human";

const isFinished = (tk: Ticket) => tk.group === "done" || tk.group === "wontfix";

export function newQueue(options: Partial<QueueOptions> | null | undefined): TicketQueue {
  return { items: [], options: { ...DEFAULT_QUEUE_OPTIONS, ...options }, status: { kind: "ready" } };
}

const itemOf = (lot: Lot, tk: Ticket): QueueItem => ({
  ticket: tk.path,
  lot: lot.dir,
  lotTitle: lot.title,
  number: tk.number,
  title: tk.title,
  state: "waiting",
});

/** Peut-on ajouter ce ticket ? Pas un doublon, ni fait, ni `wontfix`. */
export function canAdd(q: TicketQueue | undefined, tk: Ticket): boolean {
  return !isFinished(tk) && !q?.items.some((it) => it.ticket === tk.path);
}

/** Ajoute un ticket en fin de file (file inchangée si `canAdd` refuse). */
export function addTicket(q: TicketQueue, lot: Lot, tk: Ticket): TicketQueue {
  if (!canAdd(q, tk)) return q;
  return { ...q, items: [...q.items, itemOf(lot, tk)] };
}

/** Tickets *À faire* du lot que « Mettre le lot en file » ajouterait, par numéro. */
export function lotCandidates(q: TicketQueue | undefined, lot: Lot, options: QueueOptions): Ticket[] {
  return [...lot.tickets]
    .sort((a, b) => a.number - b.number)
    .filter((tk) => tk.group === "todo" && canAdd(q, tk) && !(options.skipHuman && isForHuman(tk)));
}

/** « Mettre le lot en file » : ses tickets *À faire*, par numéro, sans `ready-for-human` si l'option est active. */
export function addLot(q: TicketQueue, lot: Lot): TicketQueue {
  const add = lotCandidates(q, lot, q.options);
  return add.length === 0 ? q : { ...q, items: [...q.items, ...add.map((tk) => itemOf(lot, tk))] };
}

/** Monte (`delta` < 0) ou descend un ticket. */
export function moveItem(q: TicketQueue, ticket: string, delta: number): TicketQueue {
  const i = q.items.findIndex((it) => it.ticket === ticket);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= q.items.length) return q;
  const items = [...q.items];
  [items[i], items[j]] = [items[j], items[i]];
  return { ...q, items };
}

/** Retire un ticket (pas celui en cours, ni en review). */
export function removeItem(q: TicketQueue, ticket: string): TicketQueue {
  const it = q.items.find((x) => x.ticket === ticket);
  if (!it || it === runningItem(q)) return q;
  return { ...q, items: q.items.filter((x) => x !== it) };
}

/** Ce ticket est-il dans la file, pas encore lancé ? */
export function isWaiting(q: TicketQueue | undefined, tk: Ticket): boolean {
  return !!q?.items.some((it) => it.ticket === tk.path && it.state === "waiting");
}

/** Clic sur le rond d'un ticket : le retire s'il attend dans la file, sinon l'ajoute. */
export function toggleTicket(q: TicketQueue, lot: Lot, tk: Ticket): TicketQueue {
  return isWaiting(q, tk) ? removeItem(q, tk.path) : addTicket(q, lot, tk);
}

/** La file est-elle en marche (un ticket tourne, ou elle enchaîne, ou elle attend la limite) ? */
export function isQueueActive(q: TicketQueue | undefined): boolean {
  return !!q && (q.status.kind === "running" || q.status.kind === "waitingLimit");
}

/** Ticket en cours de la file : sa conversation tourne, ou sa review avant le commit. */
export const runningItem = (q: TicketQueue | undefined) => q?.items.find((it) => it.state === "running" || it.state === "reviewing");

/** « Vider la file » : seulement quand elle n'est pas en marche et qu'aucun ticket ne tourne. */
export function canClear(q: TicketQueue | undefined): boolean {
  return !!q && !isQueueActive(q) && !runningItem(q);
}

export function clearQueue(q: TicketQueue): TicketQueue {
  return canClear(q) ? { ...q, items: [], status: { kind: "ready" }, then: null } : q;
}

export function setQueueOptions(q: TicketQueue, patch: Partial<QueueOptions>): TicketQueue {
  return { ...q, options: { ...q.options, ...patch } };
}

/** Ce qui décide si l'option Review s'applique. */
interface ReviewContext {
  /** Module Review activé. */
  reviewEnabled: boolean;
  /** Gestion de versions du projet (null : inconnue, traitée comme absente). */
  vcs: VcsKind | null;
}

/** Le menu « Review avant le commit » est-il proposé ? Module Review actif et gestion de versions. */
export const reviewOffered = (ctx: ReviewContext) => ctx.reviewEnabled && (ctx.vcs === "git" || ctx.vcs === "p4");

/**
 * Review avant le commit qui s'applique : null (aucune) si l'option n'est pas choisie, si le
 * menu n'est pas proposé, ou en git sans « Un commit par ticket » (rien n'isolerait le travail
 * du ticket). La valeur de l'option reste conservée.
 */
export function activeReview(options: QueueOptions, ctx: ReviewContext): QueueReview | null {
  if (!options.review || !reviewOffered(ctx)) return null;
  if (ctx.vcs === "git" && !options.commit) return null;
  return options.review;
}

/** Nom du reviewer spécialisé introuvable parmi `agents` (utilisables), sinon null. */
export function missingReviewer(review: QueueReview | null, agents: ReviewerAgent[]): string | null {
  const name = review?.agent;
  if (!name) return null;
  return agents.some((a) => reviewerAgentUsable(a) && a.name === name) ? null : name;
}

/**
 * Tickets qui bloquent l'élément `index` et que la file ne lèvera pas : ni faits, ni placés
 * avant lui dans la file (même lot). Liste vide : rien à signaler.
 */
export function blockWarning(q: TicketQueue, index: number, lots: Lot[]): number[] {
  const it = q.items[index];
  if (!it || it.state !== "waiting") return [];
  const lot = lots.find((l) => l.dir === it.lot);
  const tk = lot?.tickets.find((x) => x.path === it.ticket);
  if (!lot || !tk) return [];
  const before = new Set(q.items.slice(0, index).filter((x) => x.lot === it.lot).map((x) => x.number));
  return tk.blockedBy.filter((n) => {
    const dep = lot.tickets.find((x) => x.number === n);
    return dep && !isFinished(dep) && !before.has(n);
  });
}

type Step =
  /** Un ticket tourne : attendre sa fin. */
  | { kind: "wait" }
  | { kind: "launch"; index: number; lot: Lot; ticket: Ticket }
  /** Déjà fait (ou `wontfix`), ou `ready-for-human` avec l'option : sauté. */
  | { kind: "skip"; index: number; as: "alreadyDone" | "skipped" }
  /** Lancé par la file, en échec, puis fini à la main : compté comme réussi (commit compris). */
  | { kind: "doneByHand"; index: number }
  /** Review non approuvée, puis « Reprendre » : le travail est commité tel quel. */
  | { kind: "acceptReview"; index: number }
  | { kind: "stop"; reason: QueueReason }
  | { kind: "finish" };

/** Prochain pas de la file, d'après le chantier relu (`lots`). */
export function nextStep(q: TicketQueue, lots: Lot[]): Step {
  const current = runningItem(q);
  if (current) {
    if (current.state === "reviewing" && current.review?.outcome === "notApproved") return { kind: "acceptReview", index: q.items.indexOf(current) };
    return { kind: "wait" };
  }
  const index = q.items.findIndex((it) => it.state === "waiting");
  if (index < 0) return { kind: "finish" };
  const it = q.items[index];
  const lot = lots.find((l) => l.dir === it.lot);
  const tk = lot?.tickets.find((x) => x.path === it.ticket);
  if (!lot || !tk) return { kind: "stop", reason: { code: "missing", ticket: it.number } };
  if (isFinished(tk)) return it.sessionId && tk.group === "done" ? { kind: "doneByHand", index } : { kind: "skip", index, as: "alreadyDone" };
  if (q.options.skipHuman && isForHuman(tk)) return { kind: "skip", index, as: "skipped" };
  if (tk.blocked) {
    const by = tk.blockedBy.filter((n) => {
      const dep = lot.tickets.find((x) => x.number === n);
      return dep && !isFinished(dep);
    });
    return { kind: "stop", reason: { code: "blocked", ticket: it.number, by } };
  }
  return { kind: "launch", index, lot, ticket: tk };
}

export type QueueEvent =
  /** Démarrer / Reprendre : les tickets en échec repartent en attente. */
  | { type: "start" }
  | { type: "pause" }
  | { type: "stop" }
  /** Annule la Pause ou l'Arrêter demandés pendant un ticket : la file continue après lui. */
  | { type: "keepGoing" }
  /** L'app a redémarré : une file en marche revient en pause. */
  | { type: "restarted" }
  | { type: "skip"; ticket: string; as: "alreadyDone" | "skipped" }
  | { type: "halt"; reason: QueueReason }
  | { type: "finish" }
  | { type: "launched"; ticket: string; sessionId: string }
  /** Conversation du ticket fermée pendant que la file était en pause : il sera relancé. */
  | { type: "requeue"; ticket: string }
  | { type: "launchFailed"; ticket: string; error: string }
  /** Hand off : la suite remplace la conversation du ticket. */
  | { type: "conversation"; ticket: string; sessionId: string }
  | { type: "ticketDone"; ticket: string; commit?: string | null }
  /** Ticket passé à `done`, review avant le commit lancée (`max` : itérations du module Review). */
  | { type: "reviewStarted"; ticket: string; agent: string | null; max: number; reviewerId?: string }
  /** Nouveau passage du reviewer. */
  | { type: "reviewIteration"; ticket: string; iteration: number }
  /** Review approuvée : la file va commiter puis passer au suivant (`ticketDone`). */
  | { type: "reviewApproved"; ticket: string }
  /** Review non approuvée (N itérations avec des points bloquants, ou interrompue). */
  | { type: "reviewRejected"; ticket: string }
  | { type: "ticketFailed"; ticket: string; reason: QueueReason }
  /** Permission, question ou erreur : la file attend l'utilisateur. */
  | { type: "needsUser"; ticket: string; reason: QueueReason }
  /** La conversation du ticket travaille de nouveau. */
  | { type: "working"; ticket: string }
  /** Limite d'utilisation atteinte ; `until` : remise à zéro connue (ms), sinon null. */
  | { type: "rateLimited"; ticket: string; until: number | null; now: number }
  /** Pas de remise à zéro au moment de reprendre : nouvelle attente. */
  | { type: "limitRetry"; until: number };

/** Nouvel essai quand l'heure de remise à zéro est inconnue. */
export const LIMIT_RETRY_MS = 15 * 60_000;
/** Marge après la remise à zéro annoncée. */
export const LIMIT_MARGIN_MS = 60_000;

const setItem = (q: TicketQueue, ticket: string, patch: Partial<QueueItem>): TicketQueue => ({
  ...q,
  items: q.items.map((it) => (it.ticket === ticket ? { ...it, ...patch } : it)),
});

/** Statut après la fin d'un ticket (réussi) : Pause / Arrêter demandés, sinon inchangé. */
function afterTicket(q: TicketQueue): TicketQueue {
  if (!q.then) return q;
  const reason: QueueReason = { code: "user" };
  const status: QueueStatus = q.status.kind === "stopped" ? q.status : q.then === "stop" ? { kind: "stopped", reason } : { kind: "paused", reason };
  return { ...q, status, then: null };
}

/**
 * La file attend que l'utilisateur intervienne dans la conversation du ticket (permission,
 * question, erreur, limite sans reprise automatique, menu non reconnu, fin de tour sans
 * `done`) : une pause qui repart seule quand la conversation retravaille, et que
 * « Reprendre » ne lève pas (sauf fin de tour sans `done` : il relit le ticket).
 */
export const waitsForUser = (s: QueueStatus) =>
  s.kind === "paused" &&
  (s.reason.code === "waitingUser" ||
    s.reason.code === "turnError" ||
    s.reason.code === "limit" ||
    s.reason.code === "limitMenu" ||
    s.reason.code === "notDone" ||
    s.reason.code === "unreadableStatus" ||
    s.reason.code === "reviewWaitingUser");

export function reduce(q: TicketQueue, ev: QueueEvent): TicketQueue {
  switch (ev.type) {
    case "start": {
      if (isQueueActive(q) || waitsForUser(q.status)) return { ...q, then: null };
      const items = q.items.map((it) => (it.state === "failed" ? { ...it, state: "waiting" as const, reason: undefined } : it));
      return { ...q, items, status: { kind: "running" }, then: null };
    }
    case "pause":
    case "stop": {
      const reason: QueueReason = { code: "user" };
      if (runningItem(q) && (q.status.kind === "running" || waitsForUser(q.status))) return { ...q, then: ev.type };
      if (q.status.kind === "stopped" || q.status.kind === "finished" || q.status.kind === "ready") return q;
      if (ev.type === "pause" && q.status.kind === "paused") return q;
      return { ...q, status: ev.type === "stop" ? { kind: "stopped", reason } : { kind: "paused", reason }, then: null };
    }
    case "keepGoing":
      return q.then ? { ...q, then: null } : q;
    case "restarted":
      if (!isQueueActive(q) && !waitsForUser(q.status)) return q;
      return { ...q, status: { kind: "paused", reason: { code: "restarted" } }, then: null };
    case "skip":
      return setItem(q, ev.ticket, { state: ev.as });
    case "halt":
      return { ...q, status: { kind: "stopped", reason: ev.reason }, then: null };
    case "finish":
      return { ...q, status: { kind: "finished" }, then: null };
    case "launched":
      return setItem(q, ev.ticket, { state: "running", sessionId: ev.sessionId, reason: undefined, commit: undefined, review: undefined });
    case "launchFailed": {
      const it = q.items.find((x) => x.ticket === ev.ticket);
      const reason: QueueReason = { code: "launchFailed", ticket: it?.number ?? 0, error: ev.error };
      return { ...setItem(q, ev.ticket, { state: "failed", reason }), status: { kind: "stopped", reason }, then: null };
    }
    case "requeue":
      return setItem(q, ev.ticket, { state: "waiting", review: undefined });
    case "conversation":
      return setItem(q, ev.ticket, { sessionId: ev.sessionId });
    case "ticketDone": {
      const next = setItem(q, ev.ticket, { state: "done", commit: ev.commit, reason: undefined });
      const resumed = waitsForUser(next.status) || next.status.kind === "waitingLimit" ? { ...next, status: { kind: "running" } as QueueStatus } : next;
      const after = afterTicket(resumed);
      // Pas à pas : pause avant le ticket suivant (s'il en reste un ; sinon la file se termine).
      const it = after.items.find((x) => x.ticket === ev.ticket);
      if (after.options.stepByStep && it && after.status.kind === "running" && after.items.some((x) => x.state === "waiting")) {
        return { ...after, status: { kind: "paused", reason: { code: "step", ticket: it.number } } };
      }
      return after;
    }
    case "reviewStarted":
      return setItem(q, ev.ticket, { state: "reviewing", review: { agent: ev.agent, reviewerId: ev.reviewerId, iteration: 1, max: ev.max } });
    case "reviewIteration": {
      const it = q.items.find((x) => x.ticket === ev.ticket);
      if (!it?.review) return q;
      return setItem(q, ev.ticket, { review: { ...it.review, iteration: ev.iteration } });
    }
    case "reviewApproved": {
      const it = q.items.find((x) => x.ticket === ev.ticket);
      if (!it?.review) return q;
      const next = setItem(q, ev.ticket, { review: { ...it.review, outcome: "approved" } });
      return waitsForUser(next.status) ? { ...next, status: { kind: "running" } } : next;
    }
    case "reviewRejected": {
      const it = q.items.find((x) => x.ticket === ev.ticket);
      if (!it?.review) return q;
      const next = setItem(q, ev.ticket, { review: { ...it.review, outcome: "notApproved" } });
      const reason: QueueReason = { code: "reviewNotApproved", ticket: it.number };
      // Déjà arrêtée par l'utilisateur : elle le reste. Arrêter demandé : arrêtée, avec la raison de la review.
      if (next.status.kind === "stopped") return { ...next, then: null };
      return { ...next, status: q.then === "stop" ? { kind: "stopped", reason } : { kind: "paused", reason }, then: null };
    }
    case "ticketFailed": {
      const next = setItem(q, ev.ticket, { state: "failed", reason: ev.reason });
      // Déjà arrêtée par l'utilisateur : elle le reste, avec sa raison.
      if (next.status.kind === "stopped" && next.status.reason.code === "user") return { ...next, then: null };
      return { ...next, status: { kind: "stopped", reason: ev.reason }, then: null };
    }
    case "needsUser":
      if (q.status.kind !== "running" && q.status.kind !== "waitingLimit") return q;
      return { ...q, status: { kind: "paused", reason: ev.reason } };
    case "working":
      if (!waitsForUser(q.status) && q.status.kind !== "waitingLimit") return q;
      return { ...q, status: { kind: "running" } };
    case "rateLimited": {
      if (q.status.kind !== "running" && !waitsForUser(q.status)) return q;
      if (!q.options.resumeAfterLimit) return { ...q, status: { kind: "paused", reason: { code: "limit" } } };
      const known = ev.until !== null && ev.until > ev.now;
      return { ...q, status: { kind: "waitingLimit", until: known ? ev.until! + LIMIT_MARGIN_MS : ev.now + LIMIT_RETRY_MS, known } };
    }
    case "limitRetry":
      if (q.status.kind !== "waitingLimit") return q;
      return { ...q, status: { kind: "waitingLimit", until: ev.until, known: false } };
  }
}

/**
 * Remise à zéro de la limite atteinte (ms) : la plus tardive des fenêtres pleines (5 h,
 * hebdomadaire). null : aucune fenêtre pleine connue, ou remise à zéro déjà passée (relevé
 * trop ancien).
 */
export function limitResumeAt(limits: UsageLimits | null | undefined, now: number): number | null {
  const full = [limits?.fiveHour, limits?.sevenDay].filter((w) => !!w && w.usedPercentage >= 99.5);
  if (full.length === 0) return null;
  const at = Math.max(...full.map((w) => w!.resetsAt * 1000));
  return at > now ? at : null;
}

// ---- Messages tapés dans les conversations (non traduits, comme le modèle du Chantier) -------

/** Ajoutée au premier message quand l'app commit à la fin du ticket. */
export const NO_COMMIT_NOTE = "Ne fais pas de commit : l'app s'en charge à la fin du ticket.";

/** Tapé dans la conversation quand la limite d'utilisation est remise à zéro. */
export const RESUME_MESSAGE = "La limite d'utilisation est remise à zéro : reprends le ticket là où tu t'étais arrêté.";

/** Nom du reviewer dans le message du commit. */
const BASE_REVIEWER_NAME = "reviewer de base";

/**
 * Message du commit d'un ticket : « 04 Titre », ligne vide, chemin du ticket, puis l'issue de
 * la review avant le commit s'il y en a eu une.
 */
export function commitMessage(it: QueueItem): string {
  const lines = [`${ticketNumber(it.number)} ${it.title}`, "", `Chantier : ${it.ticket}`];
  const r = it.review;
  if (r?.outcome === "approved") lines.push(`Review : approuvée (${r.agent ?? BASE_REVIEWER_NAME}, ${r.iteration} ${r.iteration > 1 ? "itérations" : "itération"})`);
  else if (r?.outcome === "notApproved") lines.push("Review : non approuvée, reprise à la main");
  return lines.join("\n");
}

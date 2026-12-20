// Exécution des files de tickets du Chantier (voir queue.ts pour les décisions, et ADR 0009 :
// une fois la file démarrée, l'app lance le ticket suivant, commit, et relance après la limite
// d'utilisation ; jamais de réponse à une permission ni à une question).
//
// Tourne au niveau de l'app, vue Chantier ouverte ou non :
// - une file *En marche* sans ticket en cours relit le chantier et avance (`drive`) ;
// - l'état de la conversation du ticket en cours est suivi (`onActivity`) : fin de tour → le
//   ticket est relu (réussi : commit puis suivant ; sinon la file s'arrête), permission ou
//   question → pause, retour au travail → reprise, limite d'utilisation → attente, fermée →
//   arrêt ;
// - option « Review avant le commit » : un ticket réussi est d'abord relu en arrière-plan
//   (`startQueueReview`, mode file) ; approuvée → commit puis suivant, non approuvée → pause
//   (« Reprendre » commit tel quel), permission ou question chez l'auteur ou le reviewer →
//   pause levée quand la boucle repart, l'une des deux conversations fermée → arrêt, limite
//   d'utilisation chez l'une des deux → même attente que pour un ticket ;
// - à l'heure de reprise après la limite, le menu de la limite est fermé (reconnu à l'écran,
//   jamais à l'aveugle : écran illisible ou boîte inconnue → pause), puis seule la conversation
//   arrêtée est relancée : celle du ticket ou l'auteur de sa review reçoivent le message de
//   reprise, le reviewer sa demande de relecture ;
// - l'ordinateur reste éveillé tant qu'une file est en marche ;
// - une notification système prévient quand une file s'arrête, se termine ou attend la limite.
//
// - startQueueRunner(host)        démarre le suivi ; renvoie l'arrêt
// - startQueue / pauseQueue / stopQueue / keepQueueGoing(key)   boutons du bloc File
// - registerScreen(id, read)      lignes visibles du terminal d'une conversation (TerminalView)

import { activityDisplay, getActivity, onActivityChange, type Activity } from "../../activity";
import { api, errorMessage, isUiError, type Config, type PendingPrompt, type QueueReview, type VcsKind } from "../../api";
import { isHandoffRunning } from "../../handoff";
import { sendMessage } from "../../conversation";
import { notifySystem } from "../../notify";
import { sleep } from "../../async";
import { isTerminalRunning, writeToTerminal } from "../../pty";
import { answerKeys, parseConfirmPrompt } from "../../terminalPrompt";
import { ESC } from "../../screen";
import { t } from "../../i18n";
import { loadReviewerAgents } from "../review/command";
import { isReviewRunning, reviewLimit, startQueueReview, subscribeReviewRun, type QueueReviewOutcome, type QueueReviewStarted } from "../review/loop";
import { reviewEnabled } from "../review/settings";
import { ticketPrompt } from "./launch";
import { ticketNumber } from "./board";
import { ticketConversations } from "./links";
import { chantierTemplate } from "./settings";
import {
  activeReview,
  clearQueue,
  commitMessage,
  isQueueActive,
  limitResumeAt,
  LIMIT_MARGIN_MS,
  missingReviewer,
  LIMIT_RETRY_MS,
  NO_COMMIT_NOTE,
  nextStep,
  reduce,
  RESUME_MESSAGE,
  runningItem,
  type QueueEvent,
  type QueueItem,
  type QueueReason,
  type QueueStatus,
  type TicketQueue,
} from "./queue";
import { allQueues, getQueue, loadQueues, subscribeQueues, updateQueue } from "./queueStore";

/** Ce que l'app fournit au suivi des files. */
export interface QueueHost {
  config: () => Config | null;
  /** Dossier du projet (null : inconnu). */
  projectPath: (key: string) => string | null;
  projectName: (key: string) => string;
  /**
   * Lance la conversation d'un ticket dans le dossier du projet, sans fenêtre de worktree.
   * `started` reçoit son identifiant dès sa création ; la promesse renvoie null une fois le
   * premier message envoyé, ou le texte de l'erreur.
   */
  launch: (key: string, path: string, prompt: PendingPrompt, started: (sessionId: string) => void) => Promise<string | null>;
  /** Configuration à jour renvoyée par le backend (reviewer rangé enfant de l'auteur). */
  applyConfig: (cfg: Config) => void;
}

/** Après la fin d'un tour, délai avant de relire le ticket (écriture du fichier). */
const TURN_SETTLE_MS = 2_500;
/** Relectures du ticket avant de conclure qu'il n'est pas passé à `done`. */
const TURN_READS = 3;
/** Conversation fermée : délai avant de conclure (la suite d'un hand off peut la remplacer). */
const CLOSED_SETTLE_MS = 4_000;
/** Après avoir fermé le menu de la limite, délai avant de relire l'écran. */
const MENU_SETTLE_MS = 1_500;

let host: QueueHost | null = null;
const screens = new Map<string, () => string[]>();

/** Lignes visibles du terminal d'une conversation, pour reconnaître le menu de la limite. Renvoie le retrait. */
export function registerScreen(sessionId: string, read: () => string[]): () => void {
  screens.set(sessionId, read);
  return () => {
    if (screens.get(sessionId) === read) screens.delete(sessionId);
  };
}

function dispatch(key: string, ev: QueueEvent) {
  const prev = getQueue(key);
  if (!prev) return;
  updateQueue(key, (q) => (q ? reduce(q, ev) : q));
  const next = getQueue(key);
  if (next && next !== prev) announce(key, prev.status, next.status);
}

/** Texte d'une raison de pause ou d'arrêt (clés écrites en entier, pour la vérification du catalogue). */
export function reasonText(r: QueueReason): string {
  const n = ticketNumber;
  switch (r.code) {
    case "user":
      return t("chantier.queue.reason.user");
    case "restarted":
      return t("chantier.queue.reason.restarted");
    case "limit":
      return t("chantier.queue.reason.limit");
    case "blocked":
      return t("chantier.queue.reason.blocked", { ticket: n(r.ticket), by: r.by.map(n).join(", ") });
    case "missing":
      return t("chantier.queue.reason.missing", { ticket: n(r.ticket) });
    case "notDone":
      return t("chantier.queue.reason.notDone", { ticket: n(r.ticket) });
    case "unreadableStatus":
      return t("chantier.queue.reason.unreadableStatus", { ticket: n(r.ticket), status: r.status });
    case "waitingUser":
      return t("chantier.queue.reason.waitingUser", { ticket: n(r.ticket) });
    case "turnError":
      return t("chantier.queue.reason.turnError", { ticket: n(r.ticket) });
    case "closed":
      return t("chantier.queue.reason.closed", { ticket: n(r.ticket) });
    case "limitMenu":
      return t("chantier.queue.reason.limitMenu", { ticket: n(r.ticket) });
    case "launchFailed":
      return t("chantier.queue.reason.launchFailed", { ticket: n(r.ticket), error: r.error });
    case "commitFailed":
      return t("chantier.queue.reason.commitFailed", { ticket: n(r.ticket), error: r.error });
    case "step":
      return t("chantier.queue.reason.step", { ticket: n(r.ticket) });
    case "reviewNotApproved":
      return t("chantier.queue.reason.reviewNotApproved", { ticket: n(r.ticket) });
    case "reviewWaitingUser":
      return t("chantier.queue.reason.reviewWaitingUser", { ticket: n(r.ticket) });
    case "reviewClosed":
      return t("chantier.queue.reason.reviewClosed", { ticket: n(r.ticket) });
    case "reviewFailed":
      return t("chantier.queue.reason.reviewFailed", { ticket: n(r.ticket), error: r.error });
    case "reviewerMissing":
      return t("chantier.queue.reason.reviewerMissing", { agent: r.agent });
  }
}

/** Notification quand la file s'arrête (hors arrêt demandé), se termine ou attend la limite. */
function announce(key: string, before: QueueStatus, after: QueueStatus) {
  if (!host || before.kind === after.kind) return;
  let body: string | null = null;
  if (after.kind === "finished") body = t("chantier.queue.notify.finished");
  else if (after.kind === "stopped" && after.reason.code !== "user") body = t("chantier.queue.notify.stopped", { reason: reasonText(after.reason) });
  else if (after.kind === "waitingLimit") body = t("chantier.queue.notify.waitingLimit", { time: new Date(after.until).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
  else if (after.kind === "paused" && (after.reason.code === "limit" || after.reason.code === "limitMenu" || after.reason.code === "reviewNotApproved" || after.reason.code === "step")) body = t("chantier.queue.notify.paused", { reason: reasonText(after.reason) });
  if (body) notifySystem(host.config(), t("chantier.queue.notify.title", { project: host.projectName(key) }), body);
}

/**
 * Un ticket occupe-t-il la file (sa conversation ou sa review tourne) ? Une review non approuvée
 * ne l'occupe plus : elle attend « Reprendre », qui commit le travail tel quel.
 */
function busy(q: TicketQueue): boolean {
  const it = runningItem(q);
  return !!it && !(it.state === "reviewing" && it.review?.outcome === "notApproved");
}

const driving = new Set<string>();
const driveAgain = new Set<string>();

function scheduleDrive(key: string) {
  if (driving.has(key)) {
    driveAgain.add(key);
    return;
  }
  setTimeout(() => void drive(key), 0);
}

/** Gestionnaire de versions de chaque file en marche, détecté une fois (oublié à son arrêt). */
const vcsKinds = new Map<string, Promise<VcsKind | null>>();

function vcsKind(key: string, path: string): Promise<VcsKind | null> {
  let kind = vcsKinds.get(key);
  if (!kind) vcsKinds.set(key, (kind = api.vcsDetect(path).then((r) => r.kind, () => null)));
  return kind;
}

/** La file est-elle en git (option « un commit par ticket ») ? */
const isGit = async (key: string, path: string) => (await vcsKind(key, path)) === "git";

async function drive(key: string) {
  if (!host || driving.has(key)) return;
  driving.add(key);
  try {
    for (let guard = 0; guard < 1000; guard++) {
      const q = getQueue(key);
      if (!q || q.status.kind !== "running" || busy(q)) return;
      const path = host.projectPath(key);
      if (!path) {
        const it = q.items.find((x) => x.state === "waiting");
        dispatch(key, it ? { type: "launchFailed", ticket: it.ticket, error: t("pendingPrompts.error.noFolder") } : { type: "finish" });
        return;
      }
      const lots = await api.chantierRead(path).catch(() => null);
      const fresh = getQueue(key);
      if (!lots || !fresh || fresh.status.kind !== "running" || busy(fresh)) return;
      const step = nextStep(fresh, lots);
      switch (step.kind) {
        case "wait":
          return;
        case "finish":
          dispatch(key, { type: "finish" });
          return;
        case "stop":
          dispatch(key, { type: "halt", reason: step.reason });
          return;
        case "skip":
          dispatch(key, { type: "skip", ticket: fresh.items[step.index].ticket, as: step.as });
          continue;
        case "doneByHand":
          await ticketSucceeded(key, fresh.items[step.index]);
          continue;
        case "acceptReview":
          await completeTicket(key, fresh.items[step.index]);
          continue;
        case "launch": {
          const it = fresh.items[step.index];
          const prompt = ticketPrompt(chantierTemplate(host.config()), step.lot, step.ticket);
          if (fresh.options.commit && (await isGit(key, path))) prompt.text += `\n\n${NO_COMMIT_NOTE}`;
          const error = await host.launch(key, path, prompt, (sessionId) => dispatch(key, { type: "launched", ticket: it.ticket, sessionId }));
          if (error !== null) dispatch(key, { type: "launchFailed", ticket: it.ticket, error });
          return;
        }
      }
    }
  } finally {
    driving.delete(key);
    if (driveAgain.delete(key)) scheduleDrive(key);
  }
}

/**
 * Ticket passé à `done` : review avant le commit si elle s'applique, sinon commit (si l'option
 * est active) et ticket suivant. Pas de review si la conversation du ticket est fermée (ticket
 * fini à la main) : personne ne répondrait au reviewer. Déjà relu (file arrêtée pendant sa
 * review, puis reprise) : le backend refuserait une deuxième review, le travail est commité
 * comme une review non approuvée reprise à la main.
 */
async function ticketSucceeded(key: string, it: QueueItem) {
  const q = getQueue(key);
  const path = host?.projectPath(key);
  if (!q || !path || !host) return;
  const vcs = await vcsKind(key, path);
  const review = activeReview(q.options, { reviewEnabled: reviewEnabled(host.config()), vcs });
  if (!review || !it.sessionId || !isTerminalRunning(it.sessionId)) return completeTicket(key, it);
  if (it.review) return completeTicket(key, { ...it, review: { ...it.review, outcome: it.review.outcome ?? "notApproved" } });
  await runTicketReview(key, it, it.sessionId, path, review);
}

/** Ticket de la file `key` en review (et pas relancé entre-temps). */
const reviewingItem = (key: string, ticket: string) => getQueue(key)?.items.find((x) => x.ticket === ticket && x.state === "reviewing");

/** Review avant le commit du ticket : lancée en arrière-plan, suivie jusqu'à son issue. */
async function runTicketReview(key: string, it: QueueItem, authorId: string, path: string, review: QueueReview) {
  const fail = (reason: QueueReason) => dispatch(key, { type: "ticketFailed", ticket: it.ticket, reason });
  // Reviewer spécialisé supprimé : la file s'arrête (jamais de repli sur le reviewer de base).
  if (review.agent) {
    const agents = await loadReviewerAgents(path).catch(() => null);
    const missing = agents ? missingReviewer(review, agents) : null;
    if (missing) return fail({ code: "reviewerMissing", agent: missing });
  }
  let started: QueueReviewStarted;
  try {
    started = await startQueueReview({ authorId, cwd: path, projectKey: key, agent: review.agent });
  } catch (e) {
    // Rien à relire : rien à commiter non plus, le ticket est fini.
    if (isUiError(e, "review.nothingToReview")) return completeTicket(key, it);
    return fail({ code: "reviewFailed", ticket: it.number, error: errorMessage(e) });
  }
  if (started.config) host?.applyConfig(started.config);
  if (started.reviewerId) dispatch(key, { type: "reviewStarted", ticket: it.ticket, agent: review.agent, max: started.maxIterations, reviewerId: started.reviewerId });
  const off = subscribeReviewRun(authorId, (run) => {
    if (run && reviewingItem(key, it.ticket)) dispatch(key, { type: "reviewIteration", ticket: it.ticket, iteration: run.iteration + 1 });
  });
  let outcome: QueueReviewOutcome;
  try {
    outcome = await started.outcome;
  } finally {
    off();
  }
  await reviewFinished(key, it.ticket, outcome, authorId, started.reviewerId);
}

/** Fin de la boucle de review d'un ticket. */
async function reviewFinished(key: string, ticket: string, o: QueueReviewOutcome, authorId: string, reviewerId: string | null) {
  if (o.kind === "reviewerMissing") {
    dispatch(key, { type: "ticketFailed", ticket, reason: { code: "reviewerMissing", agent: o.agent } });
    return;
  }
  const it = reviewingItem(key, ticket);
  if (!it) return; // arrêtée (conversation fermée) ou relancée entre-temps
  if (o.kind === "approved") {
    dispatch(key, { type: "reviewIteration", ticket, iteration: o.iterations });
    dispatch(key, { type: "reviewApproved", ticket });
    const approved = reviewingItem(key, ticket);
    if (approved) await completeTicket(key, approved);
    return;
  }
  // Boucle en échec parce que l'une des deux conversations a été fermée : la file s'arrête.
  if (!isTerminalRunning(authorId)) dispatch(key, { type: "ticketFailed", ticket, reason: { code: "closed", ticket: it.number } });
  else if (reviewerId && !isTerminalRunning(reviewerId)) dispatch(key, { type: "ticketFailed", ticket, reason: { code: "reviewClosed", ticket: it.number } });
  else dispatch(key, { type: "reviewRejected", ticket });
}

/** Ticket réussi : commit si l'option est active (git), puis le ticket est marqué fait. */
async function completeTicket(key: string, it: QueueItem) {
  const q = getQueue(key);
  const path = host?.projectPath(key);
  if (!q || !path) return;
  if (q.options.commit && (await isGit(key, path))) {
    try {
      const commit = await api.vcsCommit(path, commitMessage(it));
      dispatch(key, { type: "ticketDone", ticket: it.ticket, commit });
    } catch (e) {
      dispatch(key, { type: "ticketFailed", ticket: it.ticket, reason: { code: "commitFailed", ticket: it.number, error: errorMessage(e) } });
    }
  } else {
    dispatch(key, { type: "ticketDone", ticket: it.ticket });
  }
}

/** Rôle d'une conversation suivie : celle du ticket, ou l'auteur / le reviewer de sa review. */
type Role = "ticket" | "author" | "reviewer";

/**
 * File et ticket en cours dont `sessionId` est la conversation (lancée par la file, ou sa suite
 * après un hand off : `handedOff`), ou l'une des deux conversations de sa review en cours.
 */
function itemOf(sessionId: string): { key: string; item: QueueItem; role: Role; handedOff?: boolean } | null {
  const cfg = host?.config() ?? null;
  for (const [key, q] of allQueues()) {
    const it = runningItem(q);
    if (!it) continue;
    // Ticket en review avant le commit : sa fin de tour n'est plus la fin du ticket (la boucle
    // de review suit les tours) ; une review finie ne regarde plus les conversations.
    if (it.state === "reviewing") {
      if (it.review?.outcome || !it.sessionId) continue;
      if (it.sessionId === sessionId) return { key, item: it, role: "author" };
      if (it.review?.reviewerId === sessionId) return { key, item: it, role: "reviewer" };
      continue;
    }
    if (it.sessionId === sessionId) return { key, item: it, role: "ticket" };
    const links = ticketConversations(cfg, key, it.ticket);
    if (links[links.length - 1] === sessionId) return { key, item: { ...it, sessionId }, role: "ticket", handedOff: true };
  }
  return null;
}

const stillRunning = (key: string, ticket: string, sessionId: string) => {
  const it = runningItem(getQueue(key));
  return it?.state === "running" && it.ticket === ticket && it.sessionId === sessionId;
};

/** Relectures de fin de tour à venir, par conversation, avec la file concernée. */
const turnChecks = new Map<string, { key: string; timer: ReturnType<typeof setTimeout> }>();

function cancelTurnCheck(sessionId: string) {
  clearTimeout(turnChecks.get(sessionId)?.timer);
  turnChecks.delete(sessionId);
}

/** Fin de tour : le ticket est relu ; `done` → réussi, sinon échec (après quelques relectures). */
function scheduleTurnCheck(key: string, it: QueueItem, sessionId: string) {
  cancelTurnCheck(sessionId);
  const timer = setTimeout(() => {
    turnChecks.delete(sessionId);
    void checkTurn(key, it, sessionId);
  }, TURN_SETTLE_MS);
  turnChecks.set(sessionId, { key, timer });
}

/** Attentes après la fermeture d'une conversation (voir CLOSED_SETTLE_MS), annulées à l'arrêt du suivi. */
const settleTimers = new Set<ReturnType<typeof setTimeout>>();

function afterClosedSettle(fn: () => void) {
  const timer = setTimeout(() => {
    settleTimers.delete(timer);
    fn();
  }, CLOSED_SETTLE_MS);
  settleTimers.add(timer);
}

async function checkTurn(key: string, it: QueueItem, sessionId: string) {
  const path = host?.projectPath(key);
  if (!path) return;
  // Statut brut du ticket s'il n'est pas compris (ADR 0011) à la dernière relecture.
  let unreadable: string | null = null;
  for (let i = 0; i < TURN_READS; i++) {
    if (i > 0) await sleep(TURN_SETTLE_MS);
    const a = getActivity(sessionId);
    // La conversation retravaille, ou s'est fermée (traité ailleurs) : rien à conclure.
    if (!a || a.state !== "waiting" || a.kind !== "turn" || !stillRunning(key, it.ticket, sessionId)) return;
    const lots = await api.chantierRead(path).catch(() => []);
    const tk = lots.find((l) => l.dir === it.lot)?.tickets.find((x) => x.path === it.ticket);
    if (tk?.group === "done") {
      if (stillRunning(key, it.ticket, sessionId)) await ticketSucceeded(key, it);
      return;
    }
    unreadable = tk?.unknownStatus ? (tk.status ?? "") : null;
  }
  // Pas un échec définitif : un tour peut finir avant le ticket (Claude attend une tâche de fond
  // qui le relancera, sans hook « message envoyé »). La file attend : la conversation qui
  // retravaille la relance, et sa prochaine fin de tour relit le ticket.
  if (!stillRunning(key, it.ticket, sessionId)) return;
  const reason: QueueReason = unreadable !== null ? { code: "unreadableStatus", ticket: it.number, status: unreadable } : { code: "notDone", ticket: it.number };
  dispatch(key, { type: "needsUser", ticket: it.ticket, reason });
}

async function rateLimited(key: string, it: QueueItem) {
  const limits = await api.usageLimits().catch(() => null);
  const now = Date.now();
  dispatch(key, { type: "rateLimited", ticket: it.ticket, until: limitResumeAt(limits, now), now });
}

/** Réagit à l'état de la conversation `sessionId` si c'est celle du ticket en cours d'une file. */
function onActivity(sessionId: string, next: Activity | null) {
  const found = itemOf(sessionId);
  if (!found) return;
  const { key, item, role } = found;
  if (found.handedOff) dispatch(key, { type: "conversation", ticket: item.ticket, sessionId });
  if (role !== "ticket") return onReviewActivity(key, item, role, sessionId, next);
  if (!next) {
    cancelTurnCheck(sessionId);
    if (isHandoffRunning(sessionId)) return; // la suite va la remplacer
    afterClosedSettle(() => {
      if (!getActivity(sessionId) && stillRunning(key, item.ticket, sessionId) && !isTerminalRunning(sessionId)) {
        dispatch(key, { type: "ticketFailed", ticket: item.ticket, reason: { code: "closed", ticket: item.number } });
      }
    });
    return;
  }
  if (next.state === "running") {
    cancelTurnCheck(sessionId);
    dispatch(key, { type: "working", ticket: item.ticket });
    return;
  }
  if (next.state !== "waiting") return;
  if (next.kind === "turn") scheduleTurnCheck(key, item, sessionId);
  else if (next.kind === "error" && next.detail === "rate_limit") void rateLimited(key, item);
  else if (next.kind === "error") dispatch(key, { type: "needsUser", ticket: item.ticket, reason: { code: "turnError", ticket: item.number } });
  else if (activityDisplay(next) === "action") dispatch(key, { type: "needsUser", ticket: item.ticket, reason: { code: "waitingUser", ticket: item.number } });
}

/**
 * Pendant la review d'un ticket : l'auteur ou le reviewer attend une réponse → pause, levée quand
 * il retravaille ; l'un des deux fermé → arrêt. Les fins de tour sont l'affaire de la boucle.
 */
function onReviewActivity(key: string, item: QueueItem, role: Role, sessionId: string, next: Activity | null) {
  if (!item.sessionId || !isReviewRunning(item.sessionId)) return; // boucle finie : voir reviewFinished
  if (!next) {
    afterClosedSettle(() => {
      const cur = reviewingItem(key, item.ticket);
      if (getActivity(sessionId) || !cur || cur.review?.outcome || isTerminalRunning(sessionId)) return;
      const reason: QueueReason = role === "author" ? { code: "closed", ticket: item.number } : { code: "reviewClosed", ticket: item.number };
      dispatch(key, { type: "ticketFailed", ticket: item.ticket, reason });
    });
    return;
  }
  if (next.state === "running") {
    dispatch(key, { type: "working", ticket: item.ticket });
    return;
  }
  if (next.state !== "waiting" || next.kind === "turn") return;
  // Limite d'utilisation : la boucle attend que la conversation arrêtée retravaille ; la file
  // la relance à la remise à zéro (option active) ou attend que l'utilisateur le fasse.
  if (next.kind === "error" && next.detail === "rate_limit") void rateLimited(key, item);
  else if (next.kind === "error" || activityDisplay(next) === "action") {
    dispatch(key, { type: "needsUser", ticket: item.ticket, reason: { code: "reviewWaitingUser", ticket: item.number } });
  }
}

const limitTimers = new Map<string, { until: number; timer: ReturnType<typeof setTimeout> }>();

/** Conversation à relancer après la limite, et ce qu'il faut y taper. */
interface LimitTarget {
  id: string;
  message: string;
  /** Raison de l'arrêt si elle a été fermée entre-temps. */
  closed: QueueReason;
}

/**
 * Conversation arrêtée par la limite : celle du ticket, ou pendant sa review celle que la boucle
 * attend (reviewer : sa demande de relecture en cours ; auteur : le message de reprise). null :
 * la boucle de review n'attend plus aucune conversation (rien à taper).
 */
function limitTarget(it: QueueItem & { sessionId: string }): LimitTarget | null {
  const closed: QueueReason = { code: "closed", ticket: it.number };
  if (it.state !== "reviewing") return { id: it.sessionId, message: RESUME_MESSAGE, closed };
  const limit = reviewLimit(it.sessionId);
  if (!limit) return null;
  if (limit.role === "author") return { id: limit.sessionId, message: RESUME_MESSAGE, closed };
  return { id: limit.sessionId, message: limit.prompt, closed: { code: "reviewClosed", ticket: it.number } };
}

/**
 * Heure de reprise atteinte : fermer le menu de la limite s'il est ouvert, puis relancer la
 * conversation arrêtée (et elle seule).
 */
async function resumeAfterLimit(key: string) {
  const q = getQueue(key);
  if (q?.status.kind !== "waitingLimit") return;
  const it = runningItem(q);
  if (!it?.sessionId) {
    dispatch(key, { type: "working", ticket: "" });
    return;
  }
  const target = limitTarget({ ...it, sessionId: it.sessionId });
  if (!target) {
    dispatch(key, { type: "working", ticket: it.ticket });
    return;
  }
  const id = target.id;
  if (!isTerminalRunning(id)) {
    dispatch(key, { type: "ticketFailed", ticket: it.ticket, reason: target.closed });
    return;
  }
  // Remise à zéro repoussée (fenêtre hebdomadaire pleine, relevé plus récent) : nouvelle attente.
  const now = Date.now();
  const later = limitResumeAt(await api.usageLimits().catch(() => null), now);
  // Arrêtée, mise en pause ou repartie pendant le relevé : plus rien à reprendre.
  if (getQueue(key)?.status.kind !== "waitingLimit") return;
  if (later !== null && later + LIMIT_MARGIN_MS > now + 5_000) {
    dispatch(key, { type: "limitRetry", until: later + LIMIT_MARGIN_MS });
    return;
  }
  // Écran illisible (aucun terminal affiché pour cette conversation) : pause plutôt que de taper
  // sans savoir si le menu de la limite est ouvert.
  const read = screens.get(id);
  if (!read) return menuUnknown(key, it, "");
  const box = parseConfirmPrompt(read());
  if (box) {
    const wait = box.options.findIndex((o) => /wait/i.test(o));
    const aboutLimit = /limit/i.test([box.title, ...box.details, ...box.options].join(" "));
    if (wait >= 0 && aboutLimit) await writeToTerminal(id, answerKeys(box, wait)).catch(() => {});
    else if (aboutLimit) await writeToTerminal(id, ESC).catch(() => {});
    else return menuUnknown(key, it, box.title);
    await sleep(MENU_SETTLE_MS);
    if (getQueue(key)?.status.kind !== "waitingLimit") return;
    const still = parseConfirmPrompt(read());
    if (still) return menuUnknown(key, it, still.title);
  }
  if (getQueue(key)?.status.kind !== "waitingLimit") return;
  try {
    await sendMessage(id, target.message);
    dispatch(key, { type: "working", ticket: it.ticket });
  } catch {
    dispatch(key, { type: "limitRetry", until: Date.now() + LIMIT_RETRY_MS });
  }
}

/** Boîte non reconnue (ou écran illisible, `title` vide) au moment de reprendre : pause plutôt que de taper à l'aveugle. */
function menuUnknown(key: string, it: QueueItem, title: string) {
  console.warn(
    title
      ? `[ClaudeManager] File du Chantier : boîte non reconnue au moment de reprendre (« ${title} »).`
      : "[ClaudeManager] File du Chantier : écran de la conversation illisible au moment de reprendre.",
  );
  dispatch(key, { type: "needsUser", ticket: it.ticket, reason: { code: "limitMenu", ticket: it.number } });
}

let awake = false;

function onQueuesChanged() {
  const queues = allQueues();
  // Ordinateur éveillé tant qu'une file est en marche.
  const active = [...queues.values()].some(isQueueActive);
  for (const key of vcsKinds.keys()) if (!isQueueActive(queues.get(key))) vcsKinds.delete(key);
  for (const [id, c] of turnChecks) if (!runningItem(queues.get(c.key))) cancelTurnCheck(id);
  if (active !== awake) {
    awake = active;
    api.keepAwake(active).catch(() => {});
  }
  // Minuteries de reprise après la limite.
  for (const [key, timer] of limitTimers) {
    const s = queues.get(key)?.status;
    if (s?.kind !== "waitingLimit" || s.until !== timer.until) {
      clearTimeout(timer.timer);
      limitTimers.delete(key);
    }
  }
  for (const [key, q] of queues) {
    if (q.status.kind === "waitingLimit" && !limitTimers.has(key)) {
      const until = q.status.until;
      limitTimers.set(key, { until, timer: setTimeout(() => void resumeAfterLimit(key), Math.max(0, until - Date.now())) });
    }
    if (q.status.kind === "running" && !busy(q)) scheduleDrive(key);
    // File terminée : elle se vide d'elle-même (la notification est déjà partie).
    if (q.status.kind === "finished") updateQueue(key, (x) => (x && x.status.kind === "finished" ? clearQueue(x) : x));
  }
}

/**
 * Démarrer / Reprendre. Un ticket resté en cours (app redémarrée, pause) est rattrapé : sa
 * conversation fermée → il sera relancé ; sinon son état actuel est pris en compte. Une review
 * non approuvée : son travail est commité tel quel. Une review qui ne tourne plus (app
 * redémarrée en pleine boucle) devient non approuvée : la file reste en pause, et un nouveau
 * « Reprendre » commit le travail tel quel.
 */
export function startQueue(key: string) {
  const q = getQueue(key);
  if (!q) return;
  const it = runningItem(q);
  const id = it?.sessionId;
  if (it?.state === "reviewing") {
    if (!it.review?.outcome && !(id && isReviewRunning(id))) {
      dispatch(key, { type: "reviewRejected", ticket: it.ticket });
      return;
    }
    dispatch(key, { type: "start" });
    return;
  }
  if (it && (!id || !getActivity(id))) dispatch(key, { type: "requeue", ticket: it.ticket });
  dispatch(key, { type: "start" });
  if (it && id && getActivity(id)) onActivity(id, getActivity(id));
}

export function pauseQueue(key: string) {
  dispatch(key, { type: "pause" });
}

export function stopQueue(key: string) {
  dispatch(key, { type: "stop" });
}

/** Annule la Pause ou l'Arrêter demandés pendant un ticket. */
export function keepQueueGoing(key: string) {
  dispatch(key, { type: "keepGoing" });
}

export function startQueueRunner(h: QueueHost): () => void {
  host = h;
  const offStore = subscribeQueues(onQueuesChanged);
  const offActivity = onActivityChange((sessionId, _prev, next) => onActivity(sessionId, next));
  void loadQueues().then(onQueuesChanged);
  return () => {
    offStore();
    offActivity();
    for (const { timer } of limitTimers.values()) clearTimeout(timer);
    limitTimers.clear();
    for (const { timer } of turnChecks.values()) clearTimeout(timer);
    turnChecks.clear();
    for (const timer of settleTimers) clearTimeout(timer);
    settleTimers.clear();
    if (awake) {
      awake = false;
      api.keepAwake(false).catch(() => {});
    }
    host = null;
  };
}

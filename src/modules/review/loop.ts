// Boucle automatique de la review (voir .scratch/review/spec.md et ADR 0004) : `/pair-review`
// lance une conversation reviewer en lecture seule, puis l'app relaie entre elle et l'auteur
// jusqu'à l'approbation, au plus N itérations. Le backend (src-tauri/src/review/) calcule les
// diffs, prépare les messages et lit les réponses ; ici, on tape les messages et on attend la
// fin des tours. Avant chaque message au reviewer, le backend lance la commande de vérification
// du projet, s'il en a une (étape « checking »).
//
// - startReview(...)          `/pair-review` dans une conversation (l'auteur)
// - startQueueReview(...)     review de la file du Chantier, lancée par l'app en fin de ticket
//                             (mode file : travail du ticket seul, pas de fenêtre de diff)
// - interruptReview(id)       « Interrompre » : arrêt immédiat (tour ou vérification en cours compris)
// - useReviewRun(id)          boucle en cours pour cet auteur (verrou de la saisie, bandeau)
// - isInReviewLoop(id)        auteur ou reviewer d'une boucle en cours (notifications système)
// - isLoopActive(id)          pareil, dès la préparation de la review (messages à retenir)
// - waitLoopEnd(id)           attend que `isLoopActive` soit faux
// - useReviews()              toutes les reviews, tenues à jour (évènement `review-changed`)
// - reviewOfAuthor / reviewOfReviewer   review d'une conversation, dans un sens ou l'autre
// - onLoopFinished(f)         appelé à la fin de chaque boucle (ouverture de la fenêtre de diff,
//                             si `opensDiffWindow`)
// - subscribeReviewRun(id, f) suivi hors rendu de la boucle d'un auteur (itération de la file)
// - reviewLimit(id)           mode file : conversation arrêtée par la limite d'utilisation, que
//                             la boucle attend (la file la relance à la remise à zéro)

import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, isUiError, type Config, type Review, type ReviewStopReason } from "../../api";
import { isTerminalRunning, killTerminal, startReviewerTerminal } from "../../pty";
import { newId } from "../../util";
import { talkOutcome, waitTurn } from "./turns";
import { readWithRetry } from "../../async";
import { t } from "../../i18n";

let reviews: ReadonlyMap<string, Review> = new Map();
const reviewListeners = new Set<() => void>();
let started = false;

function setReview(r: Review) {
  const next = new Map(reviews);
  next.set(r.authorId, r);
  reviews = next;
  reviewListeners.forEach((f) => f());
}

function ensureReviews() {
  if (started) return;
  started = true;
  listen<Review>("review-changed", (e) => setReview(e.payload)).catch(() => {});
  api
    .reviewList()
    .then((list) => {
      const next = new Map(reviews);
      for (const r of list) if (!next.has(r.authorId)) next.set(r.authorId, r);
      reviews = next;
      reviewListeners.forEach((f) => f());
    })
    .catch(() => {});
}

/**
 * Au démarrage de la fenêtre principale (elle seule fait tourner les boucles) : une review
 * restée « en boucle » vient d'une session précédente de l'app, fermée en pleine boucle. Elle
 * ne tourne plus : elle passe à la relecture.
 */
export async function recoverOrphanLoops(): Promise<void> {
  const list = await api.reviewList().catch(() => []);
  for (const r of list) if (r.phase === "loop" && !runs.has(r.authorId)) await api.reviewStopLoop(r.authorId, "failed").then(setReview, () => {});
}

function subscribeReviews(f: () => void) {
  ensureReviews();
  reviewListeners.add(f);
  return () => {
    reviewListeners.delete(f);
  };
}

/** Toutes les reviews (par identifiant de l'auteur). */
export function useReviews(): ReadonlyMap<string, Review> {
  return useSyncExternalStore(subscribeReviews, () => reviews);
}

/** Reviews connues maintenant, hors rendu (voir `useReviews`). */
export function knownReviews(): ReadonlyMap<string, Review> {
  ensureReviews();
  return reviews;
}

export function reviewOfAuthor(all: ReadonlyMap<string, Review>, authorId: string): Review | null {
  return all.get(authorId) ?? null;
}

export function reviewOfReviewer(all: ReadonlyMap<string, Review>, reviewerId: string): Review | null {
  for (const r of all.values()) if (r.reviewerId === reviewerId) return r;
  return null;
}

/** Étape de la boucle : vérification (commande du projet), puis on attend le reviewer, ou l'auteur. */
export type LoopStep = "checking" | "reviewer" | "author";

export interface LoopRun {
  step: LoopStep;
  /** Itérations déjà faites (0 au premier passage du reviewer : afficher `iteration + 1`). */
  iteration: number;
  /** Review de la file du Chantier (`Review.queue`). */
  queue: boolean;
  /** « Interrompre » demandé : la boucle est en train de s'arrêter. */
  interrupting: boolean;
  /** Mode file : conversation arrêtée par la limite d'utilisation, que la boucle attend. */
  limited?: LoopLimit | null;
}

/** Conversation d'une review de file arrêtée par la limite d'utilisation. */
export interface LoopLimit {
  role: "reviewer" | "author";
  sessionId: string;
  /** Message dont le tour a été arrêté (au reviewer : la demande de relecture à renvoyer). */
  prompt: string;
}

/** Abandon de l'échange en cours de chaque boucle (par auteur), par « Interrompre ». */
const aborts = new Map<string, AbortController>();

let runs: ReadonlyMap<string, LoopRun> = new Map();
const runListeners = new Set<() => void>();
/** `review` : la review à la fin de la boucle (null : introuvable). */
type FinishedListener = (authorId: string, reason: ReviewStopReason, review: Review | null) => void;
const finishedListeners = new Set<FinishedListener>();

function setRun(authorId: string, run: LoopRun | null) {
  const next = new Map(runs);
  if (run) next.set(authorId, run);
  else next.delete(authorId);
  runs = next;
  runListeners.forEach((f) => f());
}

function patchRun(authorId: string, patch: Partial<LoopRun>) {
  const cur = runs.get(authorId);
  if (cur) setRun(authorId, { ...cur, ...patch });
}

function subscribeRuns(f: () => void) {
  runListeners.add(f);
  return () => {
    runListeners.delete(f);
  };
}

/** Boucle automatique en cours pour cet auteur, ou null. */
export function useReviewRun(authorId: string): LoopRun | null {
  return useSyncExternalStore(subscribeRuns, () => runs.get(authorId) ?? null);
}

/** Suit la boucle de cet auteur hors rendu : `f` reçoit son état à chaque changement (null : finie). */
export function subscribeReviewRun(authorId: string, f: (run: LoopRun | null) => void): () => void {
  let last = runs.get(authorId) ?? null;
  return subscribeRuns(() => {
    const cur = runs.get(authorId) ?? null;
    if (cur !== last) f((last = cur));
  });
}

/**
 * Review de file arrêtée par la limite d'utilisation : la conversation que la boucle attend, ou
 * null. La boucle reprend dès que cette conversation retravaille (au reviewer, renvoyer
 * `prompt` ; à l'auteur, le message de reprise) et attend la fin de ce tour.
 */
export function reviewLimit(authorId: string): LoopLimit | null {
  return runs.get(authorId)?.limited ?? null;
}

export function isReviewRunning(authorId: string): boolean {
  return runs.has(authorId);
}

/** Conversation (auteur ou reviewer) dont la boucle automatique est en cours. */
export function isInReviewLoop(sessionId: string): boolean {
  if (runs.has(sessionId)) return true;
  ensureReviews();
  const r = reviewOfReviewer(reviews, sessionId);
  return r !== null && runs.has(r.authorId);
}

/** Auteurs dont la review se prépare (diff en cours de calcul) : la boucle n'a pas encore d'étape. */
const launching = new Set<string>();

export function isLoopActive(sessionId: string): boolean {
  return launching.has(sessionId) || isInReviewLoop(sessionId);
}

export function waitLoopEnd(sessionId: string): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (isLoopActive(sessionId)) return;
      off();
      resolve();
    };
    const off = subscribeRuns(check);
    check();
  });
}

/**
 * La fin de cette boucle ouvre-t-elle la fenêtre de diff ? Oui pour `/pair-review`, jamais pour
 * une review de la file du Chantier (elle reste ouvrable depuis la conversation).
 */
export const opensDiffWindow = (review: Review | null): boolean => !review?.queue;

/** Appelé à la fin de chaque boucle. Renvoie le désabonnement. */
export function onLoopFinished(f: FinishedListener): () => void {
  finishedListeners.add(f);
  return () => {
    finishedListeners.delete(f);
  };
}

/**
 * « Interrompre » : la boucle s'arrête sans attendre la fin du tour, qui peut ne jamais venir.
 * Le tour lancé par l'app est arrêté (Échap), comme une vérification en cours.
 */
export function interruptReview(authorId: string) {
  patchRun(authorId, { interrupting: true });
  aborts.get(authorId)?.abort();
  void api.reviewCancelCheck(authorId).catch(() => {});
}

interface StartRequest {
  authorId: string;
  cwd: string;
  projectKey: string;
  /** Reviewer spécialisé (`/pair-review <nom>`), null : pitch de base. */
  agent: string | null;
}

/** Titre de la conversation d'un reviewer spécialisé (« Review (securite) ») ; sans agent : null. */
export function reviewerTitle(review: Pick<Review, "agent">): string | null {
  return review.agent ? t("review.reviewerTitle", { name: review.agent }) : null;
}

/**
 * `/pair-review` : prépare la review (diff de la changelist cible), lance le reviewer et la boucle,
 * sans attendre sa fin. Renvoie la configuration à jour (reviewer rangé après l'auteur).
 * Erreur (rien à relire, review déjà en cours…) : rejetée, à afficher.
 */
export async function startReview(req: StartRequest): Promise<Config> {
  return (await launch(req, false)).config;
}

async function launch(req: StartRequest, queue: boolean): Promise<{ review: Review; config: Config }> {
  if (runs.has(req.authorId)) throw '{"uiError":"review.alreadyRunning","params":{}}';
  const reviewerId = newId();
  launching.add(req.authorId);
  let started: { review: Review; config: Config };
  try {
    started = await api.reviewStart(req.authorId, reviewerId, req.cwd, req.projectKey, req.agent, queue);
    setReview(started.review);
    setRun(req.authorId, { step: "checking", iteration: 0, queue, interrupting: false });
  } finally {
    launching.delete(req.authorId);
    runListeners.forEach((f) => f());
  }
  runLoop(started.review, () => api.reviewFirstMessage(req.authorId)).catch(() => finish(req.authorId, "failed"));
  return started;
}

/** Issue d'une review de la file. */
export type QueueReviewOutcome =
  /** Approuvée (remarques non bloquantes comprises) : le reviewer est fermé. */
  | { kind: "approved"; iterations: number }
  /** N itérations avec des points bloquants, « Interrompre », ou boucle en échec : le reviewer reste ouvert. */
  | { kind: "notApproved"; reason: ReviewStopReason; iterations: number }
  /** Reviewer spécialisé introuvable (agent supprimé) : rien n'est lancé. */
  | { kind: "reviewerMissing"; agent: string };

export interface QueueReviewStarted {
  /** Configuration à jour (reviewer rangé enfant de l'auteur) ; null si rien n'a été lancé. */
  config: Config | null;
  /** Conversation du reviewer ; null si rien n'a été lancé. */
  reviewerId: string | null;
  /** Nombre maximum d'itérations du module Review. */
  maxIterations: number;
  /** Résolue à la fin de la boucle (itération en cours : `subscribeReviewRun`). */
  outcome: Promise<QueueReviewOutcome>;
}

const queueWaiters = new Map<string, (o: QueueReviewOutcome) => void>();

/** Issue d'une boucle de file finie pour la raison `reason`. */
function queueOutcome(reason: ReviewStopReason, review: Review | null): QueueReviewOutcome {
  const iterations = (review?.iteration ?? 0) + 1;
  return reason === "approved" ? { kind: "approved", iterations } : { kind: "notApproved", reason, iterations };
}

/**
 * Review de la file du Chantier, lancée par l'app quand un ticket passe à `done` (voir
 * .scratch/file-chantier/spec.md, « Review avant le commit ») : même boucle que `/pair-review`,
 * mais elle relit le travail du ticket seul (git : changements non commités ; p4 : changements
 * depuis son lancement, ADR 0012), le reviewer tourne sans prendre le focus, et à la fin aucune fenêtre de diff ne
 * s'ouvre (la review reste enregistrée et ouvrable depuis la conversation). Rien n'est poussé ni
 * soumis. Erreur autre qu'un reviewer introuvable (rien à relire, review déjà en cours…) : rejetée.
 */
export async function startQueueReview(req: StartRequest): Promise<QueueReviewStarted> {
  let started: { review: Review; config: Config };
  try {
    started = await launch(req, true);
  } catch (e) {
    if (req.agent && (isUiError(e, "review.unknownAgent") || isUiError(e, "review.unknownAgentNone"))) {
      return { config: null, reviewerId: null, maxIterations: 0, outcome: Promise.resolve({ kind: "reviewerMissing", agent: req.agent }) };
    }
    throw e;
  }
  const outcome = new Promise<QueueReviewOutcome>((resolve) => queueWaiters.set(req.authorId, resolve));
  return { config: started.config, reviewerId: started.review.reviewerId, maxIterations: started.review.maxIterations, outcome };
}

async function finish(authorId: string, reason: ReviewStopReason) {
  let review: Review | null = null;
  try {
    review = await api.reviewStopLoop(authorId, reason);
    setReview(review);
  } catch {
    /* review introuvable : rien à mettre à jour */
  }
  const queue = runs.get(authorId)?.queue ?? review?.queue ?? false;
  // Mode file, approuvée : la conversation du reviewer est fermée (elle reste dans la liste).
  if (queue && reason === "approved" && review) await killTerminal(review.reviewerId).catch(() => {});
  aborts.delete(authorId);
  setRun(authorId, null);
  finishedListeners.forEach((f) => f(authorId, reason, review));
  const waiter = queueWaiters.get(authorId);
  if (waiter) {
    queueWaiters.delete(authorId);
    waiter(queueOutcome(reason, review));
  }
}

/** Évènement : « Repasser par le reviewer » dans une fenêtre de diff (charge utile : l'auteur). */
export const EVT_REVIEW_RESUME = "review-resume";

/**
 * « Repasser par le reviewer » : la boucle reprend avec les fils encore ouverts. Appelée par la
 * fenêtre principale (voir `EVT_REVIEW_RESUME`).
 */
export async function resumeReview(authorId: string): Promise<void> {
  if (runs.has(authorId)) return;
  // La vérification tourne dans `reviewResumeLoop` : le bandeau l'affiche dès maintenant.
  const queue = reviews.get(authorId)?.queue ?? false;
  setRun(authorId, { step: "checking", iteration: 0, queue, interrupting: false });
  let prompt: string;
  let review: Review | null;
  try {
    prompt = await api.reviewResumeLoop(authorId);
    review = await api.reviewGet(authorId);
  } catch (e) {
    setRun(authorId, null);
    throw e;
  }
  if (!review) return setRun(authorId, null);
  setReview(review);
  patchRun(authorId, { queue: review.queue ?? false });
  runLoop(review, async () => prompt).catch(() => finish(authorId, "failed"));
}

/**
 * Lecture de la réponse au dernier message de l'utilisateur (voir `handoff::last_reply` : un
 * texte vide ne reprend aucune consigne).
 */
const LAST_USER_MESSAGE = "";

/** `first` : premier message au reviewer (vérification comprise, d'où l'étape « checking »). */
async function runLoop(review: Review, first: () => Promise<string>): Promise<void> {
  const { authorId, reviewerId, cwd } = review;
  const abort = new AbortController();
  aborts.set(authorId, abort);
  // « Interrompre » déjà demandé (vérification de « Repasser par le reviewer »).
  if (runs.get(authorId)?.interrupting) abort.abort();
  const interrupted = () => runs.get(authorId)?.interrupting ?? false;
  /**
   * Message auquel lire la réponse après un échange. Après un arrêt sur la limite, la réponse
   * suit le message qui a relancé la conversation (reprise tapée par la file, ou message de
   * l'utilisateur) : la lecture prend alors la réponse au dernier message de l'utilisateur.
   */
  let anchor = "";
  /** Fin d'un échange en échec : « Interrompre » pendant l'échange compte comme tel. */
  const fail = (reason: ReviewStopReason) => finish(authorId, interrupted() ? "interrupted" : reason);
  const exchange = async (id: string, prompt: string, first = false) => {
    anchor = prompt;
    let outcome = await talkOutcome(id, cwd, prompt, first, abort.signal);
    // Mode file : la limite d'utilisation n'arrête pas la boucle, elle attend la reprise.
    while (outcome === "limit" && runs.get(authorId)?.queue && !interrupted()) {
      anchor = LAST_USER_MESSAGE;
      patchRun(authorId, { limited: { role: id === reviewerId ? "reviewer" : "author", sessionId: id, prompt } });
      outcome = await waitTurn(id, abort.signal);
    }
    patchRun(authorId, { limited: null });
    return outcome === "done";
  };
  patchRun(authorId, { step: "checking" });
  let prompt = await first();
  if (interrupted()) return finish(authorId, "interrupted");
  patchRun(authorId, { step: "reviewer" });
  // Le reviewer est (re)lancé avec ses options (lecture seule, modèle) s'il ne tourne pas.
  const reviewerUp = isTerminalRunning(reviewerId);
  if (!reviewerUp) await startReviewerTerminal(reviewerId, cwd, authorId, reviewerTitle(review) ?? undefined);

  if (!(await exchange(reviewerId, prompt, !reviewerUp))) return fail(reviewerUp ? "failed" : "reviewerStart");
  let reformatted = false;
  for (;;) {
    const read = anchor;
    const turn = await readWithRetry(() => api.reviewReviewerTurn(authorId, read), (t) => t.kind !== "noReply", reviewerId);
    if (turn.kind !== "verdict") {
      // Conclusion illisible : on la redemande une fois.
      if (interrupted()) return finish(authorId, "interrupted");
      if (reformatted) return finish(authorId, "invalidVerdict");
      reformatted = true;
      prompt = await api.reviewReformatMessage();
      if (!(await exchange(reviewerId, prompt))) return fail("failed");
      continue;
    }
    reformatted = false;
    // Tour de l'auteur : il répond aux remarques en attente et corrige. `false` : tour en échec.
    const authorTurn = async (toAuthor: string) => {
      patchRun(authorId, { step: "author" });
      if (!(await exchange(authorId, toAuthor))) return false;
      const read = anchor;
      await readWithRetry(() => api.reviewAuthorTurn(authorId, read), (ok) => ok, authorId);
      return true;
    };
    if (turn.approved) {
      // Approuvé avec des remarques non bloquantes : l'auteur les traite quand même, une fois,
      // sans repasser par le reviewer (rien de bloquant) ; l'utilisateur juge dans le diff, où
      // les fichiers modifiés après l'approbation sont signalés.
      const toAuthor = interrupted() ? null : await api.reviewAuthorMessage(authorId);
      if (toAuthor && !(await authorTurn(toAuthor))) return fail("authorTurn");
      return finish(authorId, "approved");
    }
    // `iteration` part de 0 : ce passage du reviewer est le n° `iteration + 1`.
    if (turn.review.iteration + 1 >= turn.review.maxIterations) return finish(authorId, "maxIterations");
    if (interrupted()) return finish(authorId, "interrupted");
    const toAuthor = await api.reviewAuthorMessage(authorId);
    // « Changements demandés » sans rien à transmettre : la boucle ne peut pas avancer.
    if (!toAuthor) return finish(authorId, turn.open > 0 ? "maxIterations" : "approved");

    if (!(await authorTurn(toAuthor))) return fail("authorTurn");
    if (interrupted()) return finish(authorId, "interrupted");

    patchRun(authorId, { step: "checking", iteration: turn.review.iteration + 1 });
    prompt = await api.reviewReviewerFollowup(authorId);
    if (interrupted()) return finish(authorId, "interrupted");
    patchRun(authorId, { step: "reviewer" });
    if (!(await exchange(reviewerId, prompt))) return fail("failed");
  }
}

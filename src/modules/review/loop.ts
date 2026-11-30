// Boucle automatique de la review (voir .scratch/review/spec.md et ADR 0004) : `/review`
// lance une conversation reviewer en lecture seule, puis l'app relaie entre elle et l'auteur
// jusqu'à l'approbation, au plus N itérations. Le backend (src-tauri/src/review/) calcule les
// diffs, prépare les messages et lit les réponses ; ici, on tape les messages et on attend la
// fin des tours.
//
// - startReview(...)          `/review` dans une conversation (l'auteur)
// - interruptReview(id)       « Interrompre » : arrêt après le tour en cours
// - useReviewRun(id)          boucle en cours pour cet auteur (verrou de la saisie, bandeau)
// - useReviews()              toutes les reviews, tenues à jour (évènement `review-changed`)
// - reviewOfAuthor / reviewOfReviewer   review d'une conversation, dans un sens ou l'autre
// - onLoopFinished(f)         appelé à la fin de chaque boucle (ouverture de la fenêtre de diff)

import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type Config, type Review, type ReviewStopReason } from "../../api";
import { sendMessage } from "../../conversation";
import { sendWhenReady, sleep, waitForTurnEnd } from "../../handoff";
import { startReviewerTerminal } from "../../pty";
import { newId } from "../../util";

// ---- Reviews connues ----------------------------------------------------------------------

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
      // Boucle d'une session précédente de l'app (fermée en pleine boucle) : elle ne tourne
      // plus, la review passe à la relecture.
      for (const r of list) if (r.phase === "loop" && !runs.has(r.authorId)) api.reviewStopLoop(r.authorId, "failed").then(setReview, () => {});
    })
    .catch(() => {});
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

export function reviewOfAuthor(all: ReadonlyMap<string, Review>, authorId: string): Review | null {
  return all.get(authorId) ?? null;
}

export function reviewOfReviewer(all: ReadonlyMap<string, Review>, reviewerId: string): Review | null {
  for (const r of all.values()) if (r.reviewerId === reviewerId) return r;
  return null;
}

// ---- Boucles en cours ---------------------------------------------------------------------

/** Étape de la boucle : on attend le reviewer, ou l'auteur. */
export type LoopStep = "reviewer" | "author";

export interface LoopRun {
  step: LoopStep;
  iteration: number;
  /** « Interrompre » demandé : arrêt après le tour en cours. */
  interrupting: boolean;
}

let runs: ReadonlyMap<string, LoopRun> = new Map();
const runListeners = new Set<() => void>();
const finishedListeners = new Set<(authorId: string, reason: ReviewStopReason) => void>();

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

export function isReviewRunning(authorId: string): boolean {
  return runs.has(authorId);
}

/** Appelé à la fin de chaque boucle. Renvoie le désabonnement. */
export function onLoopFinished(f: (authorId: string, reason: ReviewStopReason) => void): () => void {
  finishedListeners.add(f);
  return () => {
    finishedListeners.delete(f);
  };
}

/** « Interrompre » : la boucle s'arrête après le tour en cours. */
export function interruptReview(authorId: string) {
  patchRun(authorId, { interrupting: true });
}

/** Relectures du `.jsonl` après la fin d'un tour (la dernière ligne peut arriver juste après). */
const READ_ATTEMPTS = 6;
const READ_RETRY_MS = 400;

export interface StartRequest {
  authorId: string;
  cwd: string;
  projectKey: string;
}

/**
 * `/review` : prépare la review (diff de la changelist cible), lance le reviewer et la boucle,
 * sans attendre sa fin. Renvoie la configuration à jour (reviewer rangé après l'auteur).
 * Erreur (rien à relire, review déjà en cours…) : rejetée, à afficher.
 */
export async function startReview(req: StartRequest): Promise<Config> {
  if (runs.has(req.authorId)) throw '{"uiError":"review.alreadyRunning","params":{}}';
  const reviewerId = newId();
  const started = await api.reviewStart(req.authorId, reviewerId, req.cwd, req.projectKey);
  setReview(started.review);
  setRun(req.authorId, { step: "reviewer", iteration: 0, interrupting: false });
  runLoop(started.review, started.firstMessage).catch(() => finish(req.authorId, "failed"));
  return started.config;
}

async function finish(authorId: string, reason: ReviewStopReason) {
  try {
    setReview(await api.reviewStopLoop(authorId, reason));
  } catch {
    /* review introuvable : rien à mettre à jour */
  }
  setRun(authorId, null);
  finishedListeners.forEach((f) => f(authorId, reason));
}

/** Tape `prompt` dans `sessionId` et attend la fin du tour qu'il lance. */
async function exchange(sessionId: string, prompt: string, firstMessage = false): Promise<boolean> {
  const abort = new AbortController();
  // Abonnement avant l'envoi : le passage « en cours » ne doit pas être manqué.
  const turn = waitForTurnEnd(sessionId, abort.signal);
  const sent = firstMessage ? await sendWhenReady(sessionId, prompt) : await sendMessage(sessionId, prompt).then(() => true, () => false);
  if (!sent) {
    abort.abort();
    return false;
  }
  return (await turn) === "done";
}

/** Relit le `.jsonl` jusqu'à trouver la réponse (la dernière ligne peut arriver après le hook). */
async function readWithRetry<T>(read: () => Promise<T>, ready: (t: T) => boolean): Promise<T> {
  let last = await read();
  for (let i = 1; i < READ_ATTEMPTS && !ready(last); i++) {
    await sleep(READ_RETRY_MS);
    last = await read();
  }
  return last;
}

async function runLoop(review: Review, firstMessage: string): Promise<void> {
  const { authorId, reviewerId, cwd } = review;
  const interrupted = () => runs.get(authorId)?.interrupting ?? false;
  await startReviewerTerminal(reviewerId, cwd, authorId);

  let prompt = firstMessage;
  if (!(await exchange(reviewerId, prompt, true))) return finish(authorId, "failed");
  let reformatted = false;
  for (;;) {
    const turn = await readWithRetry(() => api.reviewReviewerTurn(authorId, prompt), (t) => t.kind !== "noReply");
    if (turn.kind !== "verdict") {
      // Conclusion illisible : on la redemande une fois.
      if (reformatted) return finish(authorId, "invalidVerdict");
      reformatted = true;
      prompt = await api.reviewReformatMessage();
      if (!(await exchange(reviewerId, prompt))) return finish(authorId, "failed");
      continue;
    }
    reformatted = false;
    if (turn.approved) return finish(authorId, "approved");
    if (turn.review.iteration >= turn.review.maxIterations) return finish(authorId, "maxIterations");
    if (interrupted()) return finish(authorId, "interrupted");
    const toAuthor = await api.reviewAuthorMessage(authorId);
    // « Changements demandés » sans rien à transmettre : la boucle ne peut pas avancer.
    if (!toAuthor) return finish(authorId, turn.open > 0 ? "maxIterations" : "approved");

    patchRun(authorId, { step: "author" });
    if (!(await exchange(authorId, toAuthor))) return finish(authorId, "failed");
    await readWithRetry(() => api.reviewAuthorTurn(authorId, toAuthor), (ok) => ok);
    if (interrupted()) return finish(authorId, "interrupted");

    prompt = await api.reviewReviewerFollowup(authorId);
    patchRun(authorId, { step: "reviewer", iteration: turn.review.iteration + 1 });
    if (!(await exchange(reviewerId, prompt))) return finish(authorId, "failed");
  }
}

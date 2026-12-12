// Boucle automatique de la review (voir .scratch/review/spec.md et ADR 0004) : `/pair-review`
// lance une conversation reviewer en lecture seule, puis l'app relaie entre elle et l'auteur
// jusqu'à l'approbation, au plus N itérations. Le backend (src-tauri/src/review/) calcule les
// diffs, prépare les messages et lit les réponses ; ici, on tape les messages et on attend la
// fin des tours. Avant chaque message au reviewer, le backend lance la commande de vérification
// du projet, s'il en a une (étape « checking »).
//
// - startReview(...)          `/pair-review` dans une conversation (l'auteur)
// - interruptReview(id)       « Interrompre » : arrêt après le tour en cours (ou de la vérification)
// - useReviewRun(id)          boucle en cours pour cet auteur (verrou de la saisie, bandeau)
// - isInReviewLoop(id)        auteur ou reviewer d'une boucle en cours (notifications système)
// - useReviews()              toutes les reviews, tenues à jour (évènement `review-changed`)
// - reviewOfAuthor / reviewOfReviewer   review d'une conversation, dans un sens ou l'autre
// - onLoopFinished(f)         appelé à la fin de chaque boucle (ouverture de la fenêtre de diff)

import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type Config, type Review, type ReviewStopReason } from "../../api";
import { ptyApi, startReviewerTerminal } from "../../pty";
import { newId } from "../../util";
import { readWithRetry, talk } from "./turns";
import { t } from "../../i18n";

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

// ---- Boucles en cours ---------------------------------------------------------------------

/** Étape de la boucle : vérification (commande du projet), puis on attend le reviewer, ou l'auteur. */
export type LoopStep = "checking" | "reviewer" | "author";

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

/** Conversation (auteur ou reviewer) dont la boucle automatique est en cours. */
export function isInReviewLoop(sessionId: string): boolean {
  if (runs.has(sessionId)) return true;
  ensureReviews();
  const r = reviewOfReviewer(reviews, sessionId);
  return r !== null && runs.has(r.authorId);
}

/** Appelé à la fin de chaque boucle. Renvoie le désabonnement. */
export function onLoopFinished(f: (authorId: string, reason: ReviewStopReason) => void): () => void {
  finishedListeners.add(f);
  return () => {
    finishedListeners.delete(f);
  };
}

/** « Interrompre » : la boucle s'arrête après le tour en cours ; une vérification en cours est arrêtée. */
export function interruptReview(authorId: string) {
  patchRun(authorId, { interrupting: true });
  void api.reviewCancelCheck(authorId).catch(() => {});
}

export interface StartRequest {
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
  if (runs.has(req.authorId)) throw '{"uiError":"review.alreadyRunning","params":{}}';
  const reviewerId = newId();
  const started = await api.reviewStart(req.authorId, reviewerId, req.cwd, req.projectKey, req.agent);
  setReview(started.review);
  setRun(req.authorId, { step: "checking", iteration: 0, interrupting: false });
  runLoop(started.review, () => api.reviewFirstMessage(req.authorId)).catch(() => finish(req.authorId, "failed"));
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

/** Évènement : « Repasser par le reviewer » dans une fenêtre de diff (charge utile : l'auteur). */
export const EVT_REVIEW_RESUME = "review-resume";

/**
 * « Repasser par le reviewer » : la boucle reprend avec les fils encore ouverts. Appelée par la
 * fenêtre principale (voir `EVT_REVIEW_RESUME`).
 */
export async function resumeReview(authorId: string): Promise<void> {
  if (runs.has(authorId)) return;
  // La vérification tourne dans `reviewResumeLoop` : le bandeau l'affiche dès maintenant.
  setRun(authorId, { step: "checking", iteration: 0, interrupting: false });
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
  runLoop(review, async () => prompt).catch(() => finish(authorId, "failed"));
}

/** `first` : premier message au reviewer (vérification comprise, d'où l'étape « checking »). */
async function runLoop(review: Review, first: () => Promise<string>): Promise<void> {
  const { authorId, reviewerId, cwd } = review;
  const interrupted = () => runs.get(authorId)?.interrupting ?? false;
  const exchange = (id: string, prompt: string, first = false) => talk(id, cwd, prompt, first);
  patchRun(authorId, { step: "checking" });
  let prompt = await first();
  if (interrupted()) return finish(authorId, "interrupted");
  patchRun(authorId, { step: "reviewer" });
  // Le reviewer est (re)lancé avec ses options (lecture seule, modèle) s'il ne tourne pas.
  const reviewerUp = (await ptyApi.list().catch(() => [])).some((p) => p.key === reviewerId && p.running);
  if (!reviewerUp) await startReviewerTerminal(reviewerId, cwd, authorId, reviewerTitle(review) ?? undefined);

  if (!(await exchange(reviewerId, prompt, !reviewerUp))) return finish(authorId, reviewerUp ? "failed" : "reviewerStart");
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
    // Tour de l'auteur : il répond aux remarques en attente et corrige. `false` : tour en échec.
    const authorTurn = async (toAuthor: string) => {
      patchRun(authorId, { step: "author" });
      if (!(await exchange(authorId, toAuthor))) return false;
      await readWithRetry(() => api.reviewAuthorTurn(authorId, toAuthor), (ok) => ok);
      return true;
    };
    if (turn.approved) {
      // Approuvé avec des remarques non bloquantes : l'auteur les traite quand même, une fois,
      // sans repasser par le reviewer (rien de bloquant) ; l'utilisateur juge dans le diff, où
      // les fichiers modifiés après l'approbation sont signalés.
      const toAuthor = interrupted() ? null : await api.reviewAuthorMessage(authorId);
      if (toAuthor && !(await authorTurn(toAuthor))) return finish(authorId, "authorTurn");
      return finish(authorId, "approved");
    }
    if (turn.review.iteration >= turn.review.maxIterations) return finish(authorId, "maxIterations");
    if (interrupted()) return finish(authorId, "interrupted");
    const toAuthor = await api.reviewAuthorMessage(authorId);
    // « Changements demandés » sans rien à transmettre : la boucle ne peut pas avancer.
    if (!toAuthor) return finish(authorId, turn.open > 0 ? "maxIterations" : "approved");

    if (!(await authorTurn(toAuthor))) return finish(authorId, "authorTurn");
    if (interrupted()) return finish(authorId, "interrupted");

    patchRun(authorId, { step: "checking", iteration: turn.review.iteration + 1 });
    prompt = await api.reviewReviewerFollowup(authorId);
    if (interrupted()) return finish(authorId, "interrupted");
    patchRun(authorId, { step: "reviewer" });
    if (!(await exchange(reviewerId, prompt))) return finish(authorId, "failed");
  }
}

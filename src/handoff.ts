// Hand off (voir GLOSSARY.md, « Hand off », et src-tauri/src/handoff.rs) : une conversation
// dont le contexte est trop rempli passe le relais à une nouvelle conversation du même projet,
// qui démarre avec un résumé de passation écrit par l'ancienne. Tout part d'un clic de
// l'utilisateur (ADR 0002) ; l'app tape seulement des messages, elle ne répond jamais à une
// permission.
//
// Déroulé (conduit par src/actions/handoff.ts) :
// 1. requestSummary()        tape la consigne dans le terminal de la parente, attend la fin du
//                            tour et lit sa réponse dans le `.jsonl` (handoff_summary) ;
//                            réglage « Relire le résumé » activé : attend ensuite que
//                            l'utilisateur le valide, modifié ou non (jamais pour une
//                            conversation de la file du Chantier) ;
// 2. la suite est créée dans le même dossier, puis sendWhenReady() lui tape son premier
//    message dès que Claude Code a démarré ;
// 3. api.handoffFinish()     section et couleur de la parente pour la suite, lien
//                            parente → suite, archivage de la parente.
//
// - useHandoffBlocker(id)    raison pour laquelle Hand off est grisé (null : disponible)
// - useHandoffState(id)      hand off en cours pour cette conversation (bandeau, Annuler)
// - cancelHandoff(id)        « Annuler » pendant la rédaction du résumé (Échap dans le terminal
//                            annule aussi : voir requestSummary) ou sa relecture
// - useHandoffReview(id)     résumé à relire, avec le texte de l'app qui l'entoure (null : aucun)
// - acceptHandoff(id, text)  « Créer la suite » : la suite reçoit le résumé `text`
// - isHandoffInReview(id)    relecture en cours : fermer le terminal perdrait les corrections
// - handoffNeedsReview(id)   la main reviendra à l'utilisateur à la fin de la rédaction
// - handoffPrompt(cfg)       consigne du résumé de passation (réglages, ou texte par défaut)
// - successorOf / parentOf   lien parente → suite enregistré dans config.json

import { useSyncExternalStore } from "react";
import { api, errorMessage, type Config, type HandoffSummary } from "./api";
import { activityDisplay, getActivity, subscribeActivity, useActivities, type Activity } from "./activity";
import { sendInterrupt, sendMessage } from "./conversation";
import { t } from "./i18n";
import { isRunConversation } from "./modules/scheduledTasks/store";
import { readWithRetry, sleep } from "./async";

/** Consigne par défaut du résumé de passation (modifiable dans les réglages). Envoyée à la
 *  conversation : non traduite. */
export const DEFAULT_HANDOFF_PROMPT =
  "Rédige un résumé de passation pour une nouvelle conversation qui reprendra ce travail sans voir celle-ci : objectif, état actuel, décisions prises et pourquoi, fichiers touchés, points en suspens, prochaines étapes. Réponds uniquement par ce résumé, en Markdown.";

/** Explication du bouton Hand off grisé. */
const handoffUnavailable = () => t("handoff.blocker.unavailable");

export function handoffPrompt(cfg: Config): string {
  return cfg.handoffPrompt?.trim() || DEFAULT_HANDOFF_PROMPT;
}

/** Change la consigne (null, vide ou texte par défaut : retour au texte par défaut). */
export function setHandoffPrompt(cfg: Config, text: string | null): Config {
  const trimmed = text?.trim();
  return { ...cfg, handoffPrompt: trimmed && trimmed !== DEFAULT_HANDOFF_PROMPT ? trimmed : null };
}

/** Suite d'une conversation, si elle a passé le relais. */
export function successorOf(cfg: Config, parentId: string): string | null {
  return cfg.handoffLinks[parentId]?.successorId ?? null;
}

/** Parente et suite d'une conversation, avec leur titre, pour les liens de l'interface. */
export interface HandoffLineage {
  parent: { id: string; title: string } | null;
  successor: { id: string; title: string } | null;
}

/** Parente d'une conversation, si elle est la suite d'un hand off. */
export function parentOf(cfg: Config, successorId: string): string | null {
  for (const [parent, link] of Object.entries(cfg.handoffLinks)) if (link.successorId === successorId) return parent;
  return null;
}

/** Étape d'un hand off en cours : rédaction du résumé, relecture (réglage) — annulables —, puis création de la suite. */
type HandoffPhase = "summary" | "review" | "creating";

/** Premier message de la suite, découpé autour du résumé : `before` et `after` sont écrits par l'app. */
export interface HandoffReview {
  before: string;
  summary: string;
  after: string;
}

/** Le résumé commence après cette balise (`SUMMARY_OPEN` dans handoff.rs) ; un titre, sur une ligne, ne peut pas la contenir. */
const SUMMARY_OPEN = "<handoff-summary>\n";

function splitFirstMessage({ summary, firstMessage }: HandoffSummary): HandoffReview {
  const start = firstMessage.indexOf(SUMMARY_OPEN) + SUMMARY_OPEN.length;
  return { before: firstMessage.slice(0, start), summary, after: firstMessage.slice(start + summary.length) };
}

interface Running {
  phase: HandoffPhase;
  abort: AbortController;
  /** Le résumé doit être relu par l'utilisateur avant la création de la suite. */
  needsReview: () => boolean;
  /** Pendant la relecture : le texte affiché, et la suite à donner à « Créer la suite ». */
  review?: { text: HandoffReview; accept: (summary: string) => void };
}

let running: ReadonlyMap<string, Running> = new Map();
const listeners = new Set<() => void>();

function setRunning(sessionId: string, r: Running | null) {
  const next = new Map(running);
  if (r) next.set(sessionId, r);
  else next.delete(sessionId);
  running = next;
  listeners.forEach((f) => f());
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

export function useHandoffState(sessionId: string): HandoffPhase | null {
  return useSyncExternalStore(subscribe, () => running.get(sessionId)?.phase ?? null);
}

export function isHandoffRunning(sessionId: string): boolean {
  return running.has(sessionId);
}

export function useHandoffReview(sessionId: string): HandoffReview | null {
  return useSyncExternalStore(subscribe, () => running.get(sessionId)?.review?.text ?? null);
}

export function isHandoffInReview(sessionId: string): boolean {
  return running.get(sessionId)?.phase === "review";
}

/** Nombre de résumés de passation en relecture. */
export function handoffsInReview(): number {
  return [...running.values()].filter((r) => r.phase === "review").length;
}

export function handoffNeedsReview(sessionId: string): boolean {
  return running.get(sessionId)?.needsReview() ?? false;
}

/** Passe le hand off à l'étape suivante (création de la suite : il n'est plus annulable). */
function markHandoffCreating(sessionId: string) {
  const r = running.get(sessionId);
  if (r) setRunning(sessionId, { ...r, phase: "creating", review: undefined });
}

/** Fin du hand off (réussi, annulé ou en échec). */
export function endHandoff(sessionId: string) {
  setRunning(sessionId, null);
}

export function cancelHandoff(sessionId: string) {
  const r = running.get(sessionId);
  if (r && r.phase !== "creating") r.abort.abort();
}

/** Sans effet si le résumé est vide, ou si la parente travaille (son terminal va être fermé). */
export function acceptHandoff(sessionId: string, summary: string) {
  const text = summary.trim();
  if (text && !handoffBlocker(sessionId, getActivity(sessionId), null)) running.get(sessionId)?.review?.accept(text);
}

/** Raison pour laquelle Hand off est indisponible (null : disponible). */
export function handoffBlocker(sessionId: string, a: Activity | null | undefined, phase: HandoffPhase | null): string | null {
  if (phase) return t("handoff.blocker.running");
  // Son prochain message serait pris pour le compte rendu, et le terminal fermé.
  if (isRunConversation(sessionId)) return t("scheduledTasks.run.busy");
  // « À toi » : fin de tour, ou conversation démarrée (mais pas juste lancée : Claude Code
  // n'a peut-être pas encore fini de démarrer).
  if (activityDisplay(a) !== "yours" || (a?.kind === "start" && a.event === "Launch")) return handoffUnavailable();
  return null;
}

/** Comme handoffBlocker, mis à jour à chaque changement d'état (composants React). */
export function useHandoffBlocker(sessionId: string): string | null {
  const activity = useActivities().get(sessionId);
  return handoffBlocker(sessionId, activity, useHandoffState(sessionId));
}

type SummaryResult = { kind: "ok"; summary: HandoffSummary } | { kind: "cancelled" } | { kind: "failed"; message: string };

/** Fin d'un tour : fini, interrompu par l'utilisateur, erreur d'API, terminal fermé, ou attente abandonnée. */
type TurnEnd = "done" | "interrupted" | "error" | "closed" | "cancelled";

/**
 * Attend la fin du tour lancé par la consigne : l'agent passe « en cours », puis « à toi ».
 * Une permission ou une question en cours de route se règle dans le terminal, comme d'habitude.
 */
export function waitForTurnEnd(sessionId: string, signal: AbortSignal): Promise<TurnEnd> {
  return new Promise((resolve) => {
    let started = false;
    let unsubscribe = () => {};
    const finish = (r: TurnEnd) => {
      unsubscribe();
      signal.removeEventListener("abort", onAbort);
      resolve(r);
    };
    const onAbort = () => finish("cancelled");
    unsubscribe = subscribeActivity(sessionId, (a) => {
      if (!a) return finish("closed");
      if (a.state === "running") started = true;
      else if (started && a.kind === "error") finish("error");
      else if (started && a.kind === "turn") finish(a.event === "Interrupt" ? "interrupted" : "done");
    });
    signal.addEventListener("abort", onAbort);
  });
}

/** Attend « Créer la suite » (résumé relu), « Annuler » ou la fermeture du terminal de la parente. */
function waitForReview(sessionId: string, text: HandoffReview): Promise<{ summary: string } | "cancelled" | "closed"> {
  return new Promise((resolve) => {
    const r = running.get(sessionId);
    if (!r || r.abort.signal.aborted) return resolve("cancelled");
    if (!getActivity(sessionId)) return resolve("closed");
    const { signal } = r.abort;
    let unsubscribe = () => {};
    const finish = (result: { summary: string } | "cancelled" | "closed") => {
      unsubscribe();
      signal.removeEventListener("abort", onAbort);
      resolve(result);
    };
    const onAbort = () => finish("cancelled");
    signal.addEventListener("abort", onAbort);
    unsubscribe = subscribeActivity(sessionId, (a) => {
      if (!a) finish("closed");
    });
    setRunning(sessionId, { ...r, phase: "review", review: { text, accept: (summary) => finish({ summary }) } });
  });
}

/**
 * Étape 1 : tape la consigne dans le terminal de la parente, attend la fin du tour et lit
 * sa réponse. Marque le hand off comme en cours (il le reste jusqu'à `endHandoff`, sauf
 * annulation ou échec ici). `needsReview` : l'utilisateur relit le résumé avant la suite.
 */
export async function requestSummary(sessionId: string, cwd: string | null, prompt: string, parentTitle: string, needsReview: () => boolean = () => false): Promise<SummaryResult> {
  if (running.has(sessionId)) return { kind: "cancelled" };
  const abort = new AbortController();
  setRunning(sessionId, { phase: "summary", abort, needsReview });
  const fail = (message: string): SummaryResult => {
    endHandoff(sessionId);
    return { kind: "failed", message };
  };
  // Abonnement avant l'envoi : le passage « en cours » ne doit pas être manqué.
  const turn = waitForTurnEnd(sessionId, abort.signal);
  try {
    await sendMessage(sessionId, prompt);
  } catch (e) {
    abort.abort();
    return fail(t("handoff.failed.impossible", { error: errorMessage(e) }));
  }
  const outcome = await turn;
  // Échap dans le terminal pendant la rédaction : le résumé serait incomplet, comme « Annuler ».
  if (outcome === "cancelled" || outcome === "interrupted") {
    // Annulé alors que l'agent rédigeait encore : on l'arrête, comme la touche Échap.
    if (getActivity(sessionId)?.state === "running") sendInterrupt(sessionId).catch(() => {});
    endHandoff(sessionId);
    return { kind: "cancelled" };
  }
  if (outcome === "closed") return fail(t("handoff.failed.terminalClosed"));
  if (outcome === "error") return fail(t("handoff.failed.turnError"));
  let summary: HandoffSummary | null;
  try {
    summary = await readWithRetry(() => api.handoffSummary(sessionId, cwd, prompt, parentTitle), Boolean, sessionId, abort.signal);
  } catch (e) {
    return fail(t("handoff.failed.impossible", { error: errorMessage(e) }));
  }
  if (abort.signal.aborted) {
    endHandoff(sessionId);
    return { kind: "cancelled" };
  }
  if (!summary) return fail(t("handoff.failed.emptySummary"));
  if (needsReview()) {
    const text = splitFirstMessage(summary);
    const reviewed = await waitForReview(sessionId, text);
    if (reviewed === "closed") return fail(t("handoff.failed.terminalClosed"));
    if (reviewed === "cancelled") {
      endHandoff(sessionId);
      return { kind: "cancelled" };
    }
    summary = { summary: reviewed.summary, firstMessage: text.before + reviewed.summary + text.after };
  }
  markHandoffCreating(sessionId);
  return { kind: "ok", summary };
}

/** Délai maximal de démarrage de Claude Code dans la suite. */
const READY_TIMEOUT_MS = 90_000;
/** Après le démarrage, petit délai pour que la zone de saisie de Claude Code soit prête. */
const READY_DELAY_MS = 800;

/**
 * Étape 2 : tape le premier message de la suite dès que Claude Code y a démarré (hook
 * `SessionStart`). Renvoie false si le terminal s'est fermé ou n'a pas démarré à temps, ou à
 * l'abandon de `signal` (rien n'est alors tapé). `held` : vrai au moment de taper, rien ne l'est.
 */
export function sendWhenReady(sessionId: string, text: string, signal?: AbortSignal, held?: () => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    let seen = false;
    let done = false;
    let unsubscribe = () => {};
    const finish = async (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      unsubscribe();
      signal?.removeEventListener("abort", onAbort);
      if (!ok) return resolve(false);
      await sleep(READY_DELAY_MS);
      if (signal?.aborted || held?.()) return resolve(false);
      try {
        await sendMessage(sessionId, text);
        resolve(true);
      } catch {
        resolve(false);
      }
    };
    const check = (a: Activity | null) => {
      if (a) seen = true;
      if (a?.kind === "start" && a.event !== "Launch") finish(true);
      else if (!a && seen) finish(false);
    };
    const onAbort = () => void finish(false);
    const timer = setTimeout(() => finish(false), READY_TIMEOUT_MS);
    if (signal?.aborted) return onAbort();
    signal?.addEventListener("abort", onAbort);
    unsubscribe = subscribeActivity(sessionId, check);
    check(getActivity(sessionId));
  });
}

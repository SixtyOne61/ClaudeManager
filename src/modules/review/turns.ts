// Échanges avec une conversation pendant une review : taper un message, attendre la fin du tour
// qu'il lance, relire la réponse ; et la **file d'attente** de l'auteur (spec, « Fils de
// commentaire ») : l'auteur traite un message à la fois, les suivants attendent.
//
// - talkOutcome(id, cwd, prompt)     tape `prompt` (relance le terminal au besoin) et attend la fin du tour
// - waitTurn(id, signal)             attend que la conversation retravaille, puis la fin de ce tour
//   (`signal` abandonné : l'attente cesse aussitôt, et le tour lancé est arrêté par Échap)
// - enqueueAuthor(authorId, job)     ajoute un échange à la file de l'auteur
// - useAuthorQueue(authorId)         échange en cours et nombre en attente (affichage)
// - authorQueues / subscribeAuthorQueues   toutes les files de cette fenêtre, hors rendu
//
// Chaque fenêtre a ses files : celle d'une review dans sa fenêtre de diff, celle des commentaires
// des Changements dans la fenêtre principale (src/changeThreads.ts). Un verrou commun à toutes les
// fenêtres (`exclusive`) leur fait respecter « un message à la fois ».

import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getActivity, isAgentBusy, subscribeActivity } from "../../activity";
import { sendInterrupt, sendMessage } from "../../conversation";
import { sendWhenReady, waitForTurnEnd } from "../../handoff";
import { isTerminalRunning, resumeInTerminal } from "../../pty";
import { readWithRetry } from "../../async";

/**
 * Attend que la conversation ne travaille plus : fin du tour en cours, et réponse de
 * l'utilisateur à une permission / question en attente (l'app n'y répond jamais : l'Entrée du
 * message validerait l'option surlignée). L'abandon de `signal` met fin à l'attente.
 */
function waitIdle(sessionId: string, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (signal?.aborted || !isAgentBusy(getActivity(sessionId))) {
        unsubscribe();
        signal?.removeEventListener("abort", check);
        resolve();
      }
    };
    const unsubscribe = subscribeActivity(sessionId, check);
    signal?.addEventListener("abort", check);
    check();
  });
}

/** Délai laissé au hook `UserPromptSubmit` après l'envoi : au-delà, le message n'est pas parti. */
const TURN_START_TIMEOUT_MS = 60_000;
/** Délai laissé aux signaux habituels d'une interruption (`.jsonl`, écran) avant de la déclarer. */
const INTERRUPT_SETTLE_MS = 6000;

/**
 * Arrête par Échap le tour lancé par l'app. Interrompu avant toute réponse, Claude Code ne
 * signale rien, et l'écran d'un reviewer sans onglet n'est pas lu (src/interrupt.ts) : sans
 * évènement plus récent, l'app déclare elle-même l'interruption, sinon la conversation
 * resterait « en cours ».
 */
async function stopTurn(sessionId: string): Promise<void> {
  await sendInterrupt(sessionId).catch(() => {});
  const last = getActivity(sessionId);
  setTimeout(() => {
    const a = getActivity(sessionId);
    if (isAgentBusy(a) && a?.at === last?.at) invoke("activity_interrupted", { sessionId, at: Date.now() }).catch(() => {});
  }, INTERRUPT_SETTLE_MS);
}

/** Issue d'un tour : fini, arrêté sur la limite d'utilisation (`rate_limit`), en échec, ou message
 *  retenu (`held`) et donc pas tapé. */
type TalkOutcome = "done" | "limit" | "failed" | "held";

function outcomeOf(sessionId: string, end: Awaited<ReturnType<typeof waitForTurnEnd>>): TalkOutcome {
  // Interrompu dans le terminal par l'utilisateur : la réponse déjà écrite est lue quand même.
  if (end === "done" || end === "interrupted") return "done";
  return end === "error" && getActivity(sessionId)?.detail === "rate_limit" ? "limit" : "failed";
}

/**
 * Attend que la conversation retravaille (message de reprise tapé par l'app, ou relance par
 * l'utilisateur), puis la fin de ce tour. `signal` : abandon (issue « failed »), le tour en
 * cours est arrêté.
 */
export async function waitTurn(sessionId: string, signal: AbortSignal): Promise<TalkOutcome> {
  if (signal.aborted) return "failed";
  const end = await waitForTurnEnd(sessionId, signal);
  if (end === "cancelled" && isAgentBusy(getActivity(sessionId))) await stopTurn(sessionId);
  return outcomeOf(sessionId, end);
}

/**
 * Tape `prompt` dans la conversation et attend la fin du tour qu'il lance. Terminal fermé : il
 * est relancé (`claude --resume`) et le message part dès que Claude Code a démarré.
 * `firstMessage` : terminal tout juste lancé par l'appelant. Abandon de `signal`
 * (« Interrompre ») : issue « failed » aussitôt ; le message n'est pas tapé, ou son tour est arrêté.
 * `held` : regardé juste avant de taper, une fois la conversation libre.
 */
export async function talkOutcome(sessionId: string, cwd: string, prompt: string, firstMessage = false, signal?: AbortSignal, held?: () => boolean): Promise<TalkOutcome> {
  if (signal?.aborted) return "failed";
  let starting = firstMessage;
  if (!starting && !isTerminalRunning(sessionId)) {
    // Sans terminal affiché (fenêtre de diff) : l'app répond elle-même à la console.
    await resumeInTerminal(sessionId, cwd, 120, 40, true);
    starting = true;
  }
  if (!starting) await waitIdle(sessionId, signal);
  if (signal?.aborted) return "failed";
  if (!starting && held?.()) return "held";
  const abort = new AbortController();
  // Abonnement avant l'envoi : le passage « en cours » ne doit pas être manqué.
  const turn = waitForTurnEnd(sessionId, abort.signal);
  let begun = false;
  const unsubscribe = subscribeActivity(sessionId, (a) => {
    if (isAgentBusy(a)) begun = true;
  });
  const sent = starting ? await sendWhenReady(sessionId, prompt, signal, held) : await sendMessage(sessionId, prompt).then(() => true, () => false);
  if (!sent) {
    unsubscribe();
    abort.abort();
    return starting && held?.() ? "held" : "failed";
  }
  // Message avalé (Claude Code pas prêt, boîte ouverte…) : aucun tour ne commence, donc aucun ne
  // finirait.
  const onAbort = () => abort.abort();
  const timer = setTimeout(() => {
    if (!begun) abort.abort();
  }, TURN_START_TIMEOUT_MS);
  signal?.addEventListener("abort", onAbort);
  if (signal?.aborted) onAbort();
  const end = await turn;
  clearTimeout(timer);
  unsubscribe();
  signal?.removeEventListener("abort", onAbort);
  if (end === "cancelled" && signal?.aborted) await stopTurn(sessionId);
  return outcomeOf(sessionId, end);
}

/** Ce que demande un échange : la réponse à un fil, le message de commit, la correction d'un push refusé. */
export type AuthorTask = { kind: "thread"; threadId: string } | { kind: "commitMessage" } | { kind: "pushError" };

interface AuthorJob {
  /** Affichage : « l'auteur répond… » / « en attente » sur le fil, « l'auteur rédige… »… */
  task: AuthorTask;
  /** Tant que `active()`, l'échange reste « en attente » ; `end()` en attend la fin. */
  hold?: { active: () => boolean; end: () => Promise<void> };
  /** Message à taper. */
  prompt: () => Promise<string>;
  /** Fin du tour : lit et enregistre la réponse ; `true` quand elle a été trouvée. */
  record: (prompt: string) => Promise<boolean>;
}

export interface QueueState {
  current: AuthorTask | null;
  waiting: AuthorTask[];
}

const queues = new Map<string, { jobs: AuthorJob[]; busy: boolean; cwd: string }>();
let states: ReadonlyMap<string, QueueState> = new Map();
const listeners = new Set<() => void>();

function publish(authorId: string, current: AuthorTask | null) {
  const q = queues.get(authorId);
  const next = new Map(states);
  next.set(authorId, { current, waiting: q?.jobs.map((j) => j.task) ?? [] });
  states = next;
  listeners.forEach((f) => f());
}

export const EMPTY_QUEUE: QueueState = { current: null, waiting: [] };

/** Échange en cours et échanges en attente chez cet auteur. */
export function useAuthorQueue(authorId: string): QueueState {
  return useSyncExternalStore(subscribeAuthorQueues, () => states.get(authorId) ?? EMPTY_QUEUE);
}

export function subscribeAuthorQueues(f: () => void): () => void {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

/** Files non vides de cette fenêtre, par auteur. */
export const authorQueues = (): ReadonlyMap<string, QueueState> => states;

/** Ajoute un échange à la file de l'auteur. Résolue à la fin de cet échange (`false` : échec). */
export function enqueueAuthor(authorId: string, cwd: string, job: AuthorJob): Promise<boolean> {
  return new Promise((resolve) => {
    let q = queues.get(authorId);
    if (!q) queues.set(authorId, (q = { jobs: [], busy: false, cwd }));
    q.jobs.push(job);
    doneOf.set(job, resolve);
    publish(authorId, states.get(authorId)?.current ?? null);
    if (!q.busy) void drain(authorId);
  });
}

/** Exécute `f` quand aucune fenêtre n'échange plus avec cet auteur. */
function exclusive(authorId: string, f: () => Promise<void>): Promise<void> {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(`author-${authorId}`, f) : f();
}

const doneOf = new WeakMap<AuthorJob, (ok: boolean) => void>();

async function drain(authorId: string) {
  const q = queues.get(authorId);
  if (!q) return;
  q.busy = true;
  while (q.jobs.length) {
    const job = q.jobs[0];
    if (job.hold?.active()) await job.hold.end();
    await exclusive(authorId, async () => {
      q.jobs.shift();
      publish(authorId, job.task);
      let ok = false;
      try {
        const prompt = await job.prompt();
        const outcome = await talkOutcome(authorId, q.cwd, prompt, false, undefined, job.hold?.active);
        if (outcome === "held") {
          // Retenu pendant l'attente : remis en tête, et le verrou est rendu.
          q.jobs.unshift(job);
          return publish(authorId, null);
        }
        ok = outcome === "done" && (await readWithRetry(() => job.record(prompt), (x) => x, authorId));
      } catch {
        ok = false;
      }
      // Le suivant peut attendre (`hold`, autre fenêtre) : celui-ci n'est plus « en cours ».
      publish(authorId, null);
      doneOf.get(job)?.(ok);
    });
  }
  // File vide : oubliée (l'échange suivant en recrée une).
  queues.delete(authorId);
  const next = new Map(states);
  next.delete(authorId);
  states = next;
  listeners.forEach((f) => f());
}

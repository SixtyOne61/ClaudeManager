// Échanges avec une conversation pendant une review : taper un message, attendre la fin du tour
// qu'il lance, relire la réponse ; et la **file d'attente** de l'auteur (spec, « Fils de
// commentaire ») : l'auteur traite un message à la fois, les suivants attendent.
//
// - talk(id, cwd, prompt)            tape `prompt` (relance le terminal au besoin) et attend la fin du tour
// - talkOutcome(id, cwd, prompt)     pareil, en distinguant un arrêt sur la limite d'utilisation
// - waitTurn(id, signal)             attend que la conversation retravaille, puis la fin de ce tour
// - readWithRetry(read, ready)       relit le `.jsonl` jusqu'à trouver la réponse
// - enqueueAuthor(authorId, job)     ajoute un échange à la file de l'auteur
// - useAuthorQueue(authorId)         échange en cours et nombre en attente (affichage)

import { useSyncExternalStore } from "react";
import { getActivity, isAgentBusy, subscribeActivity } from "../../activity";
import { sendMessage } from "../../conversation";
import { sendWhenReady, sleep, waitForTurnEnd } from "../../handoff";
import { ptyApi, resumeInTerminal } from "../../pty";

/** Relectures du `.jsonl` après la fin d'un tour (la dernière ligne peut arriver juste après). */
const READ_ATTEMPTS = 6;
const READ_RETRY_MS = 400;

export async function readWithRetry<T>(read: () => Promise<T>, ready: (t: T) => boolean): Promise<T> {
  let last = await read();
  for (let i = 1; i < READ_ATTEMPTS && !ready(last); i++) {
    await sleep(READ_RETRY_MS);
    last = await read();
  }
  return last;
}

/** Le terminal de la conversation tourne-t-il (dans n'importe quelle fenêtre) ? */
async function isRunning(sessionId: string): Promise<boolean> {
  const list = await ptyApi.list().catch(() => []);
  return list.some((p) => p.key === sessionId && p.running);
}

/**
 * Attend que la conversation ne travaille plus : fin du tour en cours, et réponse de
 * l'utilisateur à une permission / question en attente (l'app n'y répond jamais : l'Entrée du
 * message validerait l'option surlignée).
 */
function waitIdle(sessionId: string): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (!isAgentBusy(getActivity(sessionId))) {
        unsubscribe();
        resolve();
      }
    };
    const unsubscribe = subscribeActivity(sessionId, check);
    check();
  });
}

/**
 * Tape `prompt` dans la conversation et attend la fin du tour qu'il lance. Terminal fermé : il
 * est relancé (`claude --resume`) et le message part dès que Claude Code a démarré.
 * `firstMessage` : terminal tout juste lancé par l'appelant.
 */
export async function talk(sessionId: string, cwd: string, prompt: string, firstMessage = false): Promise<boolean> {
  return (await talkOutcome(sessionId, cwd, prompt, firstMessage)) === "done";
}

/** Issue d'un tour : fini, arrêté sur la limite d'utilisation (`rate_limit`), ou en échec. */
export type TalkOutcome = "done" | "limit" | "failed";

function outcomeOf(sessionId: string, end: Awaited<ReturnType<typeof waitForTurnEnd>>): TalkOutcome {
  if (end === "done") return "done";
  return end === "error" && getActivity(sessionId)?.detail === "rate_limit" ? "limit" : "failed";
}

/**
 * Attend que la conversation retravaille (message de reprise tapé par l'app, ou relance par
 * l'utilisateur), puis la fin de ce tour. `signal` : abandon (issue « failed »).
 */
export async function waitTurn(sessionId: string, signal: AbortSignal): Promise<TalkOutcome> {
  return outcomeOf(sessionId, await waitForTurnEnd(sessionId, signal));
}

/** Comme `talk`, en distinguant un tour arrêté sur la limite d'utilisation. */
export async function talkOutcome(sessionId: string, cwd: string, prompt: string, firstMessage = false): Promise<TalkOutcome> {
  let starting = firstMessage;
  if (!starting && !(await isRunning(sessionId))) {
    // Sans terminal affiché (fenêtre de diff) : l'app répond elle-même à la console.
    await resumeInTerminal(sessionId, cwd, 120, 40, true);
    starting = true;
  }
  if (!starting) await waitIdle(sessionId);
  const abort = new AbortController();
  // Abonnement avant l'envoi : le passage « en cours » ne doit pas être manqué.
  const turn = waitForTurnEnd(sessionId, abort.signal);
  const sent = starting ? await sendWhenReady(sessionId, prompt) : await sendMessage(sessionId, prompt).then(() => true, () => false);
  if (!sent) {
    abort.abort();
    return "failed";
  }
  return outcomeOf(sessionId, await turn);
}

// ---- File d'attente de l'auteur -----------------------------------------------------------

/** Ce que demande un échange : la réponse à un fil, le message de commit, la correction d'un push refusé. */
export type AuthorTask = { kind: "thread"; threadId: string } | { kind: "commitMessage" } | { kind: "pushError" };

export interface AuthorJob {
  /** Affichage : « l'auteur répond… » / « en attente » sur le fil, « l'auteur rédige… »… */
  task: AuthorTask;
  /** Message à taper. */
  prompt: () => Promise<string>;
  /** Fin du tour : lit et enregistre la réponse ; `true` quand elle a été trouvée. */
  record: (prompt: string) => Promise<boolean>;
}

interface QueueState {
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

const EMPTY: QueueState = { current: null, waiting: [] };

/** Échange en cours et échanges en attente chez cet auteur. */
export function useAuthorQueue(authorId: string): QueueState {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => {
        listeners.delete(f);
      };
    },
    () => states.get(authorId) ?? EMPTY,
  );
}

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

const doneOf = new WeakMap<AuthorJob, (ok: boolean) => void>();

async function drain(authorId: string) {
  const q = queues.get(authorId);
  if (!q) return;
  q.busy = true;
  while (q.jobs.length) {
    const job = q.jobs.shift()!;
    publish(authorId, job.task);
    let ok = false;
    try {
      const prompt = await job.prompt();
      ok = (await talk(authorId, q.cwd, prompt)) && (await readWithRetry(() => job.record(prompt), (x) => x));
    } catch {
      ok = false;
    }
    doneOf.get(job)?.(ok);
  }
  q.busy = false;
  publish(authorId, null);
}

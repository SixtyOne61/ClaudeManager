// Fils de commentaire des Changements (.scratch/changements/spec.md, « Commentaires »), hors
// review. Enregistrés par src-tauri/src/changes_threads.rs, affichés par ChangesWindow.tsx avec
// les composants de la review.
//
// Les commentaires partent de la **fenêtre principale**, par la file de l'auteur
// (modules/review/turns.ts) : fermer la fenêtre des Changements ne perd pas ceux qui attendent.
// Quitter l'app, si : le fil reste, « sans réponse », et on peut le renvoyer.
//
// - startThreadSender()        fenêtre principale : envoie les commentaires demandés
// - useThreadQueue(id)         fenêtre des Changements : la file de la conversation, et l'envoi
// - onThreadsChanged(id, f)    fils modifiés
// - fullPath / samePath        chemin complet d'un fichier affiché, comparaison
// - shownText(lignes, plage)   texte d'une plage affichée
// - placeThread(fil, …)        où placer un fil dans le diff affiché

import { useCallback, useEffect, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { api, type ReviewThread } from "./api";
import type { DiffRow } from "./diff";
import { isLoopActive, waitLoopEnd } from "./modules/review/loop";
import { authorQueues, EMPTY_QUEUE, enqueueAuthor, subscribeAuthorQueues, type QueueState } from "./modules/review/turns";

const EVT_THREADS = "changes-threads";
const EVT_SEND = "changes-thread-send";
/** Files de la fenêtre principale, par conversation. */
const EVT_QUEUES = "changes-queues";
const EVT_ASK_QUEUES = "changes-queues-ask";

interface SendRequest {
  sessionId: string;
  cwd: string;
  threadId: string;
}
type Queues = Record<string, QueueState>;

export function startThreadSender(): () => void {
  const publish = () => void emit(EVT_QUEUES, Object.fromEntries(authorQueues()) satisfies Queues);
  const offQueues = subscribeAuthorQueues(publish);
  const offs = [
    listen<SendRequest>(EVT_SEND, ({ payload: { sessionId, cwd, threadId } }) => {
      void enqueueAuthor(sessionId, cwd, {
        task: { kind: "thread", threadId },
        hold: { active: () => isLoopActive(sessionId), end: () => waitLoopEnd(sessionId) },
        prompt: () => api.changesThreadPrompt(sessionId, threadId, cwd),
        record: (prompt) => api.changesThreadReplyRead(sessionId, threadId, cwd, prompt),
      });
    }),
    listen(EVT_ASK_QUEUES, publish),
  ];
  // Page rechargée : les files affichées ailleurs n'existent plus.
  publish();
  return () => {
    offQueues();
    offs.forEach((off) => void off.then((f) => f()));
  };
}

/** `queue` null : pas encore connue. */
export function useThreadQueue(sessionId: string, cwd: string): { queue: QueueState | null; send: (threadId: string) => void } {
  const [queue, setQueue] = useState<QueueState | null>(null);
  useEffect(() => {
    const off = listen<Queues>(EVT_QUEUES, (e) => setQueue(e.payload[sessionId] ?? EMPTY_QUEUE));
    void off.then(() => emit(EVT_ASK_QUEUES));
    return () => void off.then((f) => f());
  }, [sessionId]);
  const send = useCallback(
    (threadId: string) => {
      // Affiché « en attente » sans attendre la réponse de la fenêtre principale.
      setQueue((q) => ({ current: q?.current ?? null, waiting: [...(q?.waiting ?? []), { kind: "thread", threadId }] }));
      void emit(EVT_SEND, { sessionId, cwd, threadId } satisfies SendRequest);
    },
    [sessionId, cwd],
  );
  return { queue, send };
}

export function onThreadsChanged(sessionId: string, f: (threads: ReviewThread[]) => void): () => void {
  const off = listen<{ sessionId: string; threads: ReviewThread[] }>(EVT_THREADS, (e) => {
    if (e.payload.sessionId === sessionId) f(e.payload.threads);
  });
  return () => void off.then((stop) => stop());
}

/** Chemin complet d'un fichier des Changements (`path` l'est déjà s'il vient d'un autre dépôt). */
export function fullPath(root: string, path: string): string {
  const slashed = path.replace(/\\/g, "/");
  return /^([A-Za-z]:|\/)/.test(slashed) ? slashed : `${root.replace(/\\/g, "/").replace(/\/+$/, "")}/${slashed}`;
}

/** Même fichier, casse ignorée sous Windows (lettre de lecteur ou chemin réseau). */
export function samePath(a: string, b: string): boolean {
  return a === b || (/^([A-Za-z]:|\/\/)/.test(a) && a.toLowerCase() === b.toLowerCase());
}

/** Texte des lignes `a` à `b` du nouveau fichier ; null si elles ne sont pas toutes affichées. */
export function shownText(rows: DiffRow[], [a, b]: [number, number]): string[] | null {
  const text = rows.filter((r) => r.new !== null && r.new >= a && r.new <= b).map((r) => r.text);
  return text.length === b - a + 1 ? text : null;
}

/** Première ligne affichée où se trouve `anchor`, la plus proche de `near`. */
export function findShown(rows: DiffRow[], anchor: string[], near: number): number | null {
  const lines = rows.filter((r) => r.new !== null);
  let best: number | null = null;
  for (let i = 0; anchor.length > 0 && i + anchor.length <= lines.length; i++) {
    const start = lines[i].new!;
    if (best !== null && Math.abs(start - near) >= Math.abs(best - near)) continue;
    if (anchor.every((text, k) => lines[i + k].new === start + k && lines[i + k].text.trimEnd() === text.trimEnd())) best = start;
  }
  return best;
}

/**
 * Ligne affichée sous laquelle placer un fil, null s'il n'y est pas. Le texte commenté est cherché
 * dans le diff : les lignes d'un fil sont celles du fichier actuel, pas celles d'un tour passé, ni
 * d'un diff lu avant la dernière modification de l'agent. `current` : diff jusqu'à l'état actuel.
 */
export function placeThread(th: ReviewThread, rows: DiffRow[], current: boolean): number | null {
  if (!th.lines) return null;
  const [a, b] = th.lines;
  const start = findShown(rows, th.anchor ?? [], a);
  if (start !== null) return start + (b - a);
  return current && th.status !== "obsolete" && rows.some((r) => r.new === b) ? b : null;
}

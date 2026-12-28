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
// - questionOn(lignes, bloc, …) question toute faite de « Pourquoi ? » sur un bloc
// - askedThread(fils, …)       fil déjà ouvert par cette question

import { useCallback, useEffect, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { api, type ReviewThread, type VcsStatus } from "./api";
import { blocksOf, type ShownBlock } from "./changes";
import type { DiffRow } from "./diff";
import { t } from "./i18n";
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
 * Lignes d'un fil dans le diff affiché (peut-être pas toutes affichées), null s'il n'y est pas. Le texte commenté est cherché
 * dans le diff : les lignes d'un fil sont celles du fichier actuel, pas celles d'un tour passé, ni
 * d'un diff lu avant la dernière modification de l'agent. `current` : diff jusqu'à l'état actuel.
 */
export function placeThread(th: ReviewThread, rows: DiffRow[], current: boolean): [number, number] | null {
  if (!th.lines) return null;
  const [a, b] = th.lines;
  const start = findShown(rows, th.anchor ?? [], a);
  if (start !== null) return [start, start + (b - a)];
  return current && th.status !== "obsolete" ? [a, b] : null;
}

/** Lignes supprimées citées au plus dans une question. */
const MAX_QUOTED = 20;

export interface Question {
  /** null : le fichier entier. */
  lines: { range: [number, number]; text: string[] } | null;
  text: string;
  /** Lignes seulement supprimées, citées dans `text`. */
  removed?: boolean;
}

/**
 * Question sur un bloc. Un fichier ajouté ou supprimé n'en a qu'un : elle porte sur le fichier. Des
 * lignes seulement supprimées n'ont plus de place dans le fichier : elle les cite, sur la ligne
 * voisine.
 */
export function questionOn(rows: DiffRow[], { first, last }: Pick<ShownBlock, "first" | "last">, status: VcsStatus): Question {
  if (status === "added") return { lines: null, text: t("changes.ask.added") };
  if (status === "deleted") return { lines: null, text: t("changes.ask.deleted") };
  const block = rows.slice(first, last + 1);
  const added = block.filter((r) => r.new !== null);
  if (added.length > 0) {
    return { lines: { range: [added[0].new!, added[added.length - 1].new!], text: added.map((r) => r.text) }, text: t("changes.ask.changed") };
  }
  const code = block.slice(0, MAX_QUOTED).map((r) => r.text);
  if (block.length > MAX_QUOTED) code.push("…");
  // Plus longue que toute suite d'accents graves du code cité.
  const fence = "`".repeat(Math.max(3, ...code.flatMap((l) => l.match(/`+/g) ?? []).map((ticks) => ticks.length + 1)));
  const near = [rows[first - 1], rows[last + 1]].find((r) => r && r.new !== null);
  return {
    lines: near ? { range: [near.new!, near.new!], text: [near.text] } : null,
    text: `${t("changes.ask.removed")}\n\n${fence}\n${code.join("\n")}\n${fence}`,
    removed: true,
  };
}

/**
 * Fil ouvert par la même question sur les mêmes lignes, le plus récent d'abord. `threads` : ceux du
 * fichier. Le fil d'une suppression ne tient qu'à une ligne voisine, souvent « } » ou vide : il a pu
 * suivre une autre ligne pareille. À défaut, le code cité le retrouve, si un seul bloc l'a supprimé.
 */
export function askedThread(threads: ReviewThread[], { lines, text, removed }: Question, rows: DiffRow[], current: boolean): ReviewThread | undefined {
  const same = threads.filter((th) => th.question && th.messages[0]?.text === text).reverse();
  const placed = same.find((th) => {
    if (!th.lines || !lines) return !th.lines && !lines;
    const [a, b] = lines.range;
    return th.lines[1] - th.lines[0] === b - a && placeThread(th, rows, current)?.[1] === b;
  });
  if (placed || !removed || same.length === 0) return placed;
  const alike = blocksOf(rows).filter((b) => questionOn(rows, b, "modified").text === text);
  return alike.length === 1 ? same[0] : undefined;
}

// Files de tickets du Chantier de tous les projets (voir queue.ts) : gardées ici, hors de la
// configuration, et enregistrées dans `queues.json` du dossier de l'app (voir
// src-tauri/src/chantier_queue.rs). Elles changent à chaque étape d'un ticket : dans
// `config.json`, un enregistrement de la configuration fait depuis un état un peu ancien les
// écraserait.
//
// - loadQueues()              lecture au démarrage ; une file en marche revient en pause
// - getQueue(key)             file d'un projet (undefined : aucune)
// - updateQueue(key, f)       change la file d'un projet et l'enregistre
// - subscribeQueues(f)        appelé à chaque changement
// - useQueue(key)             file d'un projet (composants React)
// - isQueueConversation(id)   conversation d'un ticket en cours d'une file, ou de son reviewer
//                             (jamais en veille, pas de notification de fin de tour : c'est
//                             l'app qui l'a lancée)

import { useSyncExternalStore } from "react";
import { api } from "../../api";
import { reduce, type TicketQueue } from "./queue";

let queues: ReadonlyMap<string, TicketQueue> = new Map();
const listeners = new Set<() => void>();
let loaded: Promise<void> | null = null;

/** Lit les files enregistrées (une seule fois). Une file en marche revient en pause : l'app a redémarré. */
export function loadQueues(): Promise<void> {
  loaded ??= api
    .chantierQueuesLoad()
    .then((raw) => {
      if (!raw || typeof raw !== "object") return;
      const next = new Map<string, TicketQueue>();
      for (const [key, q] of Object.entries(raw as Record<string, TicketQueue>)) {
        if (q && Array.isArray(q.items) && q.status && q.options) next.set(key, reduce(q, { type: "restarted" }));
      }
      queues = next;
      listeners.forEach((f) => f());
    })
    .catch(() => {});
  return loaded;
}

export function getQueue(key: string): TicketQueue | undefined {
  return queues.get(key);
}

export function allQueues(): ReadonlyMap<string, TicketQueue> {
  return queues;
}

let saving: Promise<void> = Promise.resolve();

/** Change la file du projet `key` (undefined : la supprimer) et l'enregistre. */
export function updateQueue(key: string, change: (q: TicketQueue | undefined) => TicketQueue | undefined) {
  const prev = queues.get(key);
  const next = change(prev);
  if (next === prev) return;
  const map = new Map(queues);
  if (next) map.set(key, next);
  else map.delete(key);
  queues = map;
  listeners.forEach((f) => f());
  const snapshot = Object.fromEntries(queues);
  saving = saving.then(() => api.chantierQueuesSave(snapshot)).catch((e) => console.warn("[ClaudeManager] File du Chantier non enregistrée", e));
}

export function subscribeQueues(f: () => void): () => void {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

const getAll = () => queues;

/** Files de tous les projets (composants React). */
export function useQueues(): ReadonlyMap<string, TicketQueue> {
  return useSyncExternalStore(subscribeQueues, getAll);
}

/** File d'un projet (composants React). */
export function useQueue(key: string): TicketQueue | undefined {
  return useQueues().get(key);
}

/** Conversation du ticket en cours d'une file, ou de son reviewer. */
export function isQueueConversation(sessionId: string): boolean {
  for (const q of queues.values())
    if (q.items.some((it) => (it.state === "running" || it.state === "reviewing") && (it.sessionId === sessionId || it.review?.reviewerId === sessionId))) return true;
  return false;
}

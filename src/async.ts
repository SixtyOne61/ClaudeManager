// Attentes : pause, et relecture d'un `.jsonl` jusqu'à y trouver la réponse.

import { listen } from "@tauri-apps/api/event";

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Après la fin d'un tour, la dernière ligne du `.jsonl` peut arriver un peu plus tard. */
const READ_WAIT_MS = 3000;

/**
 * Lit, puis relit à chaque écriture du `.jsonl` de `sessionId` (évènement
 * `conversation-changed`) jusqu'à ce que `ready` accepte le résultat, l'abandon de `signal` ou
 * la fin de l'attente ; renvoie la dernière lecture. Une erreur de lecture est propagée.
 */
export async function readWithRetry<T>(read: () => Promise<T>, ready: (t: T) => boolean, sessionId: string, signal?: AbortSignal): Promise<T> {
  let changed = false;
  let wake: (() => void) | null = null;
  // Abonnement avant la première lecture : une écriture faite pendant celle-ci n'est pas manquée.
  const unlisten = await listen<string>("conversation-changed", (e) => {
    if (e.payload !== sessionId) return;
    changed = true;
    wake?.();
  });
  const onAbort = () => wake?.();
  signal?.addEventListener("abort", onAbort);
  const deadline = Date.now() + READ_WAIT_MS;
  try {
    let last = await read();
    while (!ready(last) && !signal?.aborted) {
      const left = deadline - Date.now();
      if (!changed && left > 0) {
        await new Promise<void>((r) => {
          wake = r;
          setTimeout(r, left);
        });
        wake = null;
      }
      if (!changed || signal?.aborted) break;
      changed = false;
      last = await read();
    }
    return last;
  } finally {
    unlisten();
    signal?.removeEventListener("abort", onAbort);
  }
}

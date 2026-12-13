// Attentes : pause, et relecture d'un `.jsonl` jusqu'à y trouver la réponse.

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Relectures du `.jsonl` après la fin d'un tour (la dernière ligne peut arriver juste après). */
const READ_ATTEMPTS = 6;
const READ_RETRY_MS = 400;

/** Relit jusqu'à ce que `ready` accepte le résultat, l'abandon de `signal` ou le nombre maximal
 *  de lectures ; renvoie la dernière lecture. Une erreur de lecture est propagée. */
export async function readWithRetry<T>(read: () => Promise<T>, ready: (t: T) => boolean, signal?: AbortSignal): Promise<T> {
  let last = await read();
  for (let i = 1; i < READ_ATTEMPTS && !ready(last) && !signal?.aborted; i++) {
    await sleep(READ_RETRY_MS);
    last = await read();
  }
  return last;
}

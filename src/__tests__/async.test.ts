// Relecture d'un `.jsonl` à chaque écriture : src/async.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const handlers = vi.hoisted(() => new Set<(e: { payload: string }) => void>());
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (_name: string, f: (e: { payload: string }) => void) => {
    handlers.add(f);
    return () => handlers.delete(f);
  }),
}));

import { readWithRetry } from "../async";

const written = (id: string) => handlers.forEach((f) => f({ payload: id }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  handlers.clear();
});

it("relit à chaque écriture de la conversation, jusqu'à la réponse", async () => {
  const read = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue("réponse");
  const result = readWithRetry(read, Boolean, "s1");
  await vi.advanceTimersByTimeAsync(0);
  written("autre");
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toHaveBeenCalledTimes(1);
  written("s1");
  await vi.advanceTimersByTimeAsync(0);
  written("s1");
  await expect(result).resolves.toBe("réponse");
  expect(read).toHaveBeenCalledTimes(3);
  expect(handlers.size).toBe(0);
});

it("sans écriture, abandonne au bout de l'attente avec la dernière lecture", async () => {
  const read = vi.fn().mockResolvedValue(null);
  const result = readWithRetry(read, Boolean, "s1");
  await vi.advanceTimersByTimeAsync(3000);
  await expect(result).resolves.toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

it("l'abandon du signal arrête l'attente", async () => {
  const read = vi.fn().mockResolvedValue(null);
  const abort = new AbortController();
  const result = readWithRetry(read, Boolean, "s1", abort.signal);
  await vi.advanceTimersByTimeAsync(0);
  abort.abort();
  await expect(result).resolves.toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

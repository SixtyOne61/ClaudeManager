// Échanges d'une review (src/modules/review/turns.ts) : interruption, message jamais parti.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Activity } from "../activity";

const act = vi.hoisted(() => ({ current: null as unknown, subs: new Set<(a: unknown) => void>() }));
const invoke = vi.hoisted(() => vi.fn(async () => undefined));
const conv = vi.hoisted(() => ({ sendMessage: vi.fn(async () => {}), sendInterrupt: vi.fn(async () => {}) }));

vi.mock("@tauri-apps/api/core", () => ({ invoke, Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../conversation", () => conv);
vi.mock("../pty", () => ({ isTerminalRunning: () => true, resumeInTerminal: vi.fn() }));
vi.mock("../activity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../activity")>()),
  getActivity: () => act.current,
  subscribeActivity: (_id: string, f: (a: unknown) => void) => {
    act.subs.add(f);
    return () => act.subs.delete(f);
  },
}));

import { talkOutcome } from "../modules/review/turns";

function emit(state: Activity["state"], kind: Activity["kind"], event = "x") {
  act.current = { sessionId: "s", state, kind, event, at: Date.now() };
  [...act.subs].forEach((f) => f(act.current));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  act.subs.clear();
  emit("waiting", "turn");
});
afterEach(() => vi.useRealTimers());

it("tour normal, même long : attendu jusqu'au bout", async () => {
  const out = talkOutcome("s", "C:/p", "salut");
  await vi.advanceTimersByTimeAsync(10);
  emit("running", "prompt");
  await vi.advanceTimersByTimeAsync(600_000);
  emit("waiting", "turn");
  await expect(out).resolves.toBe("done");
  expect(conv.sendInterrupt).not.toHaveBeenCalled();
  expect(act.subs.size).toBe(0);
});

it("tour interrompu dans le terminal par l'utilisateur : la réponse déjà écrite est lue", async () => {
  const out = talkOutcome("s", "C:/p", "salut");
  await vi.advanceTimersByTimeAsync(10);
  emit("running", "prompt");
  emit("waiting", "turn", "Interrupt");
  await expect(out).resolves.toBe("done");
});

it("message jamais parti : échec au bout d'une minute", async () => {
  const out = talkOutcome("s", "C:/p", "salut");
  await vi.advanceTimersByTimeAsync(61_000);
  await expect(out).resolves.toBe("failed");
  expect(act.subs.size).toBe(0);
});

it("interruption : Échap, fin immédiate, état « en cours » corrigé s'il reste", async () => {
  const abort = new AbortController();
  const out = talkOutcome("s", "C:/p", "salut", false, abort.signal);
  await vi.advanceTimersByTimeAsync(10);
  emit("running", "prompt");
  abort.abort();
  await expect(out).resolves.toBe("failed");
  expect(conv.sendInterrupt).toHaveBeenCalledWith("s");
  await vi.advanceTimersByTimeAsync(7000);
  expect(invoke).toHaveBeenCalledWith("activity_interrupted", expect.objectContaining({ sessionId: "s" }));
});

it("interruption avant l'envoi (conversation occupée) : rien n'est tapé", async () => {
  emit("waiting", "permission");
  const abort = new AbortController();
  const out = talkOutcome("s", "C:/p", "salut", false, abort.signal);
  abort.abort();
  await expect(out).resolves.toBe("failed");
  expect(conv.sendMessage).not.toHaveBeenCalled();
  expect(conv.sendInterrupt).not.toHaveBeenCalled();
});

it("interruption pendant le démarrage de Claude Code : rien n'est tapé", async () => {
  emit("waiting", "start", "Launch");
  const abort = new AbortController();
  const out = talkOutcome("s", "C:/p", "salut", true, abort.signal);
  emit("waiting", "start", "SessionStart");
  abort.abort();
  await vi.advanceTimersByTimeAsync(1000);
  await expect(out).resolves.toBe("failed");
  expect(conv.sendMessage).not.toHaveBeenCalled();
});

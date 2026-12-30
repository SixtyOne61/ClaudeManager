// Déroulé du hand off (src/actions/handoff.ts) : quand le résumé est relu, et ce qui suit.
import { beforeEach, expect, it, vi } from "vitest";
import type { Config } from "../api";

const h = vi.hoisted(() => ({
  requestSummary: vi.fn(),
  sendWhenReady: vi.fn(async () => true),
  handoffFinish: vi.fn(async () => ({ config: {}, archiveError: null })),
  inQueue: false,
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), Channel: class {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../api", async (importOriginal) => {
  const m = await importOriginal<typeof import("../api")>();
  return { ...m, api: { ...m.api, handoffFinish: h.handoffFinish, vcsInheritChangelist: vi.fn(async () => {}) } };
});
vi.mock("../configStore", () => ({ setConfig: vi.fn() }));
vi.mock("../pty", () => ({ killTerminal: vi.fn(async () => {}) }));
vi.mock("../toasts", () => ({ toast: vi.fn(), showError: vi.fn() }));
vi.mock("../modules/chantier/queueStore", () => ({ isQueueConversation: () => h.inQueue }));
vi.mock("../handoff", () => ({
  endHandoff: vi.fn(),
  handoffBlocker: () => null,
  handoffPrompt: () => "consigne",
  isHandoffRunning: () => false,
  requestSummary: h.requestSummary,
  sendWhenReady: h.sendWhenReady,
}));

import { handoffAction } from "../actions/handoff";

const startNewConversation = vi.fn(() => "suite");

function run(handoffReview: boolean) {
  const found = { s: { id: "s", title: "Parente", cwd: "C:/p", projectKey: "p", worktree: null }, p: { key: "p", path: "C:/p" } };
  return handoffAction({
    config: { handoffReview } as Config,
    terminals: [],
    findSession: (() => found) as never,
    startNewConversation,
    releasedAt: new Map(),
    dropTab: vi.fn(),
    refresh: vi.fn(async () => {}),
    dispatch: vi.fn(),
  })("s");
}
const needsReview = () => (h.requestSummary.mock.calls[0][4] as () => boolean)();

beforeEach(() => {
  vi.clearAllMocks();
  h.inQueue = false;
  h.requestSummary.mockResolvedValue({ kind: "ok", summary: { summary: "R", firstMessage: "Premier message" } });
});

it("réglage désactivé : pas de relecture, la suite reçoit le premier message", async () => {
  await run(false);
  expect(needsReview()).toBe(false);
  expect(h.sendWhenReady).toHaveBeenCalledWith("suite", "Premier message");
  expect(h.handoffFinish).toHaveBeenCalledWith("p", "s", "suite");
});

it("réglage activé : relecture ; annulée, rien n'est créé ni archivé", async () => {
  h.requestSummary.mockResolvedValue({ kind: "cancelled" });
  await run(true);
  expect(needsReview()).toBe(true);
  expect(startNewConversation).not.toHaveBeenCalled();
  expect(h.handoffFinish).not.toHaveBeenCalled();
});

it("conversation de la file du Chantier : jamais de relecture, même si son ticket sort de la file entre-temps", async () => {
  h.inQueue = true;
  await run(true);
  h.inQueue = false;
  expect(needsReview()).toBe(false);
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invoke, state } = vi.hoisted(() => ({ invoke: vi.fn(async () => {}), state: { activity: null as unknown } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("../activity", () => ({ getActivity: () => state.activity }));

import { screenShowsWork, watchInterrupt } from "../interrupt";

// Écrans relevés avec Claude Code 2.1.358.
const WORKING = ["❯ Write a story", "✶ Nebulizing…", "────", "❯", "────", "  ⏵⏵ auto mode on (shift+tab to cycle) · esc to interrupt · ← for agents"];
const RESTORED = ["────", "❯ Write a story", "────", "  ⏵⏵ auto mode on (shift+tab to cycle)"];

describe("screenShowsWork", () => {
  it("reconnaît un tour en cours", () => {
    expect(screenShowsWork(WORKING)).toBe(true);
    expect(screenShowsWork(["✻ Thinking… (12s · ↓ 1.2k tokens)"])).toBe(true);
  });
  it("ne prend pas le reste de l'écran pour un tour en cours", () => {
    expect(screenShowsWork(RESTORED)).toBe(false);
    expect(screenShowsWork(["● Je regarde…", "✻ Worked for 12s"])).toBe(false);
  });
});

describe("watchInterrupt", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1000 });
    invoke.mockClear();
    state.activity = { state: "running", kind: "prompt", at: 500 };
  });
  afterEach(() => vi.useRealTimers());

  it("signale l'interruption, datée de l'Échap, une fois l'indicateur disparu", () => {
    let lines = WORKING;
    watchInterrupt("s", () => lines);
    vi.advanceTimersByTime(800);
    expect(invoke).not.toHaveBeenCalled();
    lines = RESTORED;
    vi.advanceTimersByTime(10_000);
    expect(invoke.mock.calls).toEqual([["activity_interrupted", { sessionId: "s", at: 1000 }]]);
  });
  it("ne signale rien si l'agent travaille toujours", () => {
    watchInterrupt("s", () => WORKING);
    vi.advanceTimersByTime(20_000);
    expect(invoke).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("ne signale rien si un message est parti depuis, ou si le suivi est arrêté", () => {
    watchInterrupt("s", () => RESTORED);
    state.activity = { state: "running", kind: "prompt", at: 1200 };
    vi.advanceTimersByTime(10_000);
    state.activity = { state: "running", kind: "prompt", at: 500 };
    watchInterrupt("s", () => RESTORED)();
    vi.advanceTimersByTime(10_000);
    expect(invoke).not.toHaveBeenCalled();
  });
});

import { describe, expect, it } from "vitest";
import type { Config } from "../api";
import { awaitsBackground, type Activity } from "../activity";
import { keptAwake, setKeepAwake, sleepDelayFor } from "../sleep";

const base = { conversations: {}, hubs: [], sleepIdleTabs: true, sleepIdleMinutes: 30 } as unknown as Config;

describe("Garder éveillé", () => {
  it("une conversation ordinaire s'endort après le délai réglé", () => {
    expect(sleepDelayFor(base, "a")).toBe(30 * 60_000);
  });

  it("une conversation gardée éveillée ne s'endort jamais", () => {
    const cfg = setKeepAwake(base, "a", true);
    expect(keptAwake(cfg, "a")).toBe(true);
    expect(sleepDelayFor(cfg, "a")).toBeNull();
    expect(sleepDelayFor(cfg, "b")).toBe(30 * 60_000);
  });

  it("décocher retire la préférence sans toucher aux autres", () => {
    const withColor = { ...base, conversations: { a: { color: "#dc2626" } } } as Config;
    const cfg = setKeepAwake(setKeepAwake(withColor, "a", true), "a", false);
    expect(keptAwake(cfg, "a")).toBe(false);
    expect(cfg.conversations.a).toEqual({ color: "#dc2626" });
  });
});

describe("Attente d'une tâche de fond", () => {
  const at = (a: Partial<Activity>): Activity => ({ sessionId: "a", state: "waiting", kind: "turn", event: "Stop", at: 1, ...a });

  it("une fin de tour avec un travail en arrière-plan attend ce travail", () => {
    expect(awaitsBackground(at({ background: true }))).toBe(true);
    expect(awaitsBackground(at({ event: "Notification", detail: "idle_prompt", background: true }))).toBe(true);
  });

  it("sans travail en arrière-plan, ou pendant le tour, ce n'est pas une attente", () => {
    expect(awaitsBackground(at({}))).toBe(false);
    expect(awaitsBackground(at({ state: "running", kind: "tool", background: true }))).toBe(false);
    expect(awaitsBackground(at({ kind: "permission", background: true }))).toBe(false);
    expect(awaitsBackground(null)).toBe(false);
  });
});

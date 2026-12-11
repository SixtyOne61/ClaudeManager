import { describe, expect, it } from "vitest";
import type { Config } from "../api";
import { keptAwake, setKeepAwake, sleepDelayFor } from "../sleep";

const base = { conversations: {}, sleepIdleMinutes: 30 } as unknown as Config;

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

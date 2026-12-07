import { describe, expect, it } from "vitest";
import { contextFill } from "../contextFill";
import type { ContextInfo } from "../suggestions";

const reading = (r: Partial<ContextInfo>): ContextInfo => ({ sessionId: "a", usedPercentage: 19, at: 1, since: 1, ...r });

describe("contextFill", () => {
  it("reprend le pourcentage de Claude Code quand il porte sur la même réponse", () => {
    // Constaté : 76 431 jetons, 19 % (fenêtre d'auto-compact de 400 k), fenêtre annoncée 1 M.
    const fill = contextFill(76_431, reading({ usedPercentage: 19, contextWindowSize: 1_000_000, tokens: 76_431 }), 1_000_000);
    expect(fill.percent).toBe(19);
    expect(fill.window).toBe(1_000_000);
    expect(Math.round(fill.autoCompactWindow!)).toBe(402_268);
  });

  it("rapporte une réponse plus récente à la fenêtre d'auto-compact déduite", () => {
    const fill = contextFill(160_000, reading({ usedPercentage: 20, contextWindowSize: 1_000_000, tokens: 80_000 }), null);
    expect(fill.percent).toBe(40);
  });

  it("sans jetons relevés : jetons / fenêtre (relevée, sinon du modèle)", () => {
    expect(contextFill(100_000, reading({ usedPercentage: 25, contextWindowSize: 400_000 }), 1_000_000)).toEqual({ percent: 25, window: 400_000, autoCompactWindow: null });
    expect(contextFill(100_000, undefined, 200_000).percent).toBe(50);
    expect(contextFill(100_000, undefined, null)).toEqual({ percent: null, window: null, autoCompactWindow: null });
  });
});

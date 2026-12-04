import { describe, expect, it } from "vitest";
import type { SessionInfo } from "../api";
import { startWeight } from "../startWeight";

/** Conversation créée il y a `hoursAgo` heures, avec ce poids de départ. */
function s(hoursAgo: number, startTokens: number | null, provisional = false): SessionInfo {
  return {
    id: String(hoursAgo),
    projectKey: "k",
    cwd: null,
    title: "",
    titleSource: "none",
    firstPrompt: null,
    createdAt: new Date(Date.UTC(2026, 11, 1) - hoursAgo * 3600_000).toISOString(),
    updatedAt: null,
    messageCount: 0,
    fileSize: 0,
    modifiedMs: 0,
    skippedLines: 0,
    startTokens,
    provisional,
  };
}

describe("startWeight", () => {
  it("rien sans poids connu", () => {
    expect(startWeight([])).toBeNull();
    expect(startWeight([s(1, null), s(2, 0), s(3, 40_000, true)])).toBeNull();
  });

  it("médiane (impaire, paire)", () => {
    expect(startWeight([s(1, 30_000), s(2, 50_000), s(3, 38_000)])).toEqual({ tokens: 38_000, count: 3 });
    expect(startWeight([s(1, 30_000), s(2, 41_001)])).toEqual({ tokens: 35_501, count: 2 });
  });

  it("seulement les 10 conversations les plus récemment créées", () => {
    const recent = Array.from({ length: 10 }, (_, i) => s(i + 1, 20_000));
    const old = Array.from({ length: 9 }, (_, i) => s(100 + i, 90_000));
    expect(startWeight([...old, ...recent])).toEqual({ tokens: 20_000, count: 10 });
    // Les conversations sans poids ne prennent pas de place dans l'échantillon.
    expect(startWeight([s(0, null), ...recent.slice(0, 9), ...old])).toEqual({ tokens: 20_000, count: 10 });
  });
});

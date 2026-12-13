import { describe, expect, it } from "vitest";
import type { ConversationUsage, Tokens } from "../api";
import { byModel, byProject, cacheRate, costOf, fillDays, periodBounds, priceOf, topConversations } from "../usage";

const tk = (input: number, cacheWrite: number, cacheRead: number, output: number): Tokens => ({ input, cacheWrite, cacheRead, output });

function conv(id: string, project: string, models: [string, Tokens][]): ConversationUsage {
  const tokens = models.reduce((a, [, t]) => tk(a.input + t.input, a.cacheWrite + t.cacheWrite, a.cacheRead + t.cacheRead, a.output + t.output), tk(0, 0, 0, 0));
  return { sessionId: id, projectKey: project, projectPath: null, title: id, archived: false, tokens, subagents: tk(0, 0, 0, 0), models: models.map(([model, tokens]) => ({ model, tokens })) };
}

describe("tarifs", () => {
  it("prend le préfixe le plus long", () => {
    expect(priceOf("claude-opus-5-5")?.input).toBe(4);
    expect(priceOf("claude-opus-5")?.input).toBe(5);
    expect(priceOf("claude-opus-4-8[1m]")?.output).toBe(25);
    expect(priceOf("gpt-5")).toBeNull();
  });

  it("calcule l'équivalent API (cache écrit à 1,25 × l'entrée)", () => {
    // 1 M d'entrée à 4 $, 1 M écrit à 5 $, 1 M lu à 0,20 $, 1 M de sortie à 20 $.
    expect(costOf(tk(1e6, 1e6, 1e6, 1e6), "claude-opus-5-5")).toBeCloseTo(29.2);
    expect(costOf(tk(1e6, 0, 0, 0), "inconnu")).toBeNull();
  });
});

describe("taux de cache", () => {
  it("lu / (lu + écrit + entrée)", () => {
    expect(cacheRate(tk(10, 90, 900, 5000))).toBeCloseTo(0.9);
    expect(cacheRate(tk(0, 0, 0, 12))).toBeNull();
  });
});

describe("période", () => {
  it("couvre les N derniers jours locaux, aujourd'hui compris", () => {
    const now = new Date(2026, 11, 4, 15, 30);
    const p = periodBounds(7, now);
    expect(p.keys).toEqual(["2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
    expect(p.starts[0]).toBe(new Date(2026, 10, 28).getTime());
    expect(p.starts[6]).toBe(new Date(2026, 11, 4).getTime());
    expect(p.to).toBe(new Date(2026, 11, 5).getTime());
  });

  it("prend chaque minuit dans le calendrier local (changement d'heure compris)", () => {
    const p = periodBounds(30, new Date(2026, 3, 10, 12));
    p.starts.forEach((s, i) => expect(s).toBe(new Date(2026, 2, 12 + i).getTime()));
    expect(p.keys[17]).toBe("2026-03-29");
  });

  it("associe les jours du rapport aux clés, par rang", () => {
    const days = fillDays([{ tokens: tk(0, 0, 0, 0), subagents: tk(0, 0, 0, 0) }, { tokens: tk(1, 2, 3, 4), subagents: tk(0, 0, 0, 0) }], ["2026-12-01", "2026-12-02", "2026-12-03"]);
    expect(days.map((d) => [d.day, d.tokens.input])).toEqual([["2026-12-01", 0], ["2026-12-02", 1], ["2026-12-03", 0]]);
  });
});

describe("classements", () => {
  const list = [
    // Beaucoup de jetons, mais sur Haiku : peu coûteux.
    conv("a", "p1", [["claude-haiku-5-5", tk(0, 0, 50e6, 1e6)]]),
    conv("b", "p2", [["claude-opus-5-5", tk(1000, 1e6, 1e6, 1e5)]]),
    conv("c", "p2", [["claude-opus-5-5", tk(0, 0, 1e5, 10)], ["claude-haiku-5-5", tk(0, 0, 0, 10)]]),
  ];

  it("range les conversations par équivalent API", () => {
    const top = topConversations(list, 2);
    expect(top.map((c) => c.sessionId)).toEqual(["b", "a"]);
  });

  it("additionne par projet et par modèle", () => {
    const projects = byProject(list);
    expect(projects.map((p) => p.key)).toEqual(["p2", "p1"]);
    expect(projects[0].tokens.cacheRead).toBe(1.1e6);
    const models = byModel(list);
    expect(models.map((m) => m.key)).toEqual(["claude-opus-5-5", "claude-haiku-5-5"]);
    expect(models[1].tokens.output).toBe(1e6 + 10);
  });
});

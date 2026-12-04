import { describe, expect, it } from "vitest";
import { parseActivityLine, plainText } from "../activityLine";

describe("parseActivityLine", () => {
  it("lit l'indicateur complet", () => {
    expect(parseActivityLine("✻ Thinking… (12s · ↓ 1.2k tokens · esc to interrupt)")).toEqual({
      verb: "Thinking",
      seconds: 12,
      tokens: { direction: "down", count: 1200 },
      interruptible: true,
    });
  });

  it("accepte d'autres verbes et symboles", () => {
    expect(parseActivityLine("✢ Pondering… (3s · esc to interrupt)")?.verb).toBe("Pondering");
    expect(parseActivityLine("· Crafting… (40s · ↓ 312 tokens · esc to interrupt)")?.verb).toBe("Crafting");
    expect(parseActivityLine("* Clauding... (5s · esc to interrupt)")?.verb).toBe("Clauding");
  });

  it("lit l'indicateur sans jetons ni durée", () => {
    expect(parseActivityLine("✶ Cogitating… (esc to interrupt)")).toEqual({ verb: "Cogitating", seconds: null, tokens: null, interruptible: true });
    expect(parseActivityLine("✳ Thinking…")).toEqual({ verb: "Thinking", seconds: null, tokens: null, interruptible: false });
  });

  it("lit les jetons envoyés, les grands nombres et les durées en minutes", () => {
    const l = parseActivityLine("✽ Synthesizing… (1m 5s · ↑ 23.4k tokens · esc to interrupt)");
    expect(l?.seconds).toBe(65);
    expect(l?.tokens).toEqual({ direction: "up", count: 23_400 });
    expect(parseActivityLine("✻ Working… (2s · ↓ 1,234 tokens · esc to interrupt)")?.tokens?.count).toBe(1234);
    expect(parseActivityLine("✻ Working… (1h 2m 3s · ↓ 2M tokens)")?.seconds).toBe(3723);
  });

  it("ignore les séquences d'échappement au milieu", () => {
    const raw = "\x1b[2K\x1b[38;5;174m✻\x1b[39m \x1b[1mThinking…\x1b[22m \x1b[2m(\x1b[0m12s\x1b[1C·\x1b[1C↓ 1.2k tokens · esc to interrupt)\x1b[22m";
    expect(parseActivityLine(raw)).toEqual({ verb: "Thinking", seconds: 12, tokens: { direction: "down", count: 1200 }, interruptible: true });
  });

  it("garde le dernier indicateur de la sortie", () => {
    const out = "✻ Thinking… (1s · esc to interrupt)\r\n✢ Thinking… (2s · ↓ 40 tokens · esc to interrupt)";
    expect(parseActivityLine(out)?.seconds).toBe(2);
  });

  it("tolère une parenthèse coupée", () => {
    expect(parseActivityLine("✻ Thinking… (7s · ↓ 9")).toMatchObject({ verb: "Thinking", seconds: 7, tokens: null });
  });

  it("renvoie null sans indicateur reconnaissable", () => {
    expect(parseActivityLine("")).toBeNull();
    expect(parseActivityLine("> Bonjour…")).toBeNull();
    expect(parseActivityLine("Loading… please wait")).toBeNull();
    expect(parseActivityLine("⏵⏵ accept edits on (shift+tab to cycle)")).toBeNull();
  });
});

describe("plainText", () => {
  it("retire les séquences et remplace les déplacements par une espace", () => {
    expect(plainText("\x1b]0;titre\x07a\x1b[3Cb\x1b[0mc")).toBe("a bc");
  });
});

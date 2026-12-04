import { describe, expect, it } from "vitest";
import { contextWindow, modelIdFromName, modelLabel } from "../models";

describe("modelLabel", () => {
  it("rend un identifiant lisible", () => {
    expect(modelLabel("claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelLabel("claude-sonnet-4-5-20250929")).toBe("Sonnet 4.5");
    expect(modelLabel("claude-haiku-5")).toBe("Haiku 5");
    expect(modelLabel("claude-opus-5[1m]")).toBe("Opus 5 (1M)");
  });
  it("garde un identifiant inconnu, sans le préfixe claude-", () => {
    expect(modelLabel("claude-experimental")).toBe("experimental");
    expect(modelLabel("gpt-x")).toBe("gpt-x");
  });
});

describe("contextWindow", () => {
  it("1 M pour les modèles récents et les variantes [1m]", () => {
    expect(contextWindow("claude-opus-5-5")).toBe(1_000_000);
    expect(contextWindow("claude-sonnet-4-6")).toBe(1_000_000);
    expect(contextWindow("claude-haiku-5-5")).toBe(1_000_000);
    expect(contextWindow("claude-fable-5-2")).toBe(1_000_000);
    expect(contextWindow("claude-sonnet-4-5[1m]")).toBe(1_000_000);
  });
  it("200 k pour les plus anciens", () => {
    expect(contextWindow("claude-sonnet-4-5-20250929")).toBe(200_000);
    expect(contextWindow("claude-haiku-4-5")).toBe(200_000);
    expect(contextWindow("claude-opus-4")).toBe(200_000);
  });
  it("null si inconnu", () => {
    expect(contextWindow("claude-opus-3")).toBeNull();
    expect(contextWindow("claude-inconnu-9")).toBeNull();
    expect(contextWindow("autre")).toBeNull();
  });
});

describe("modelIdFromName", () => {
  it("retrouve l'identifiant depuis le nom affiché par /model", () => {
    expect(modelIdFromName("Opus 5.5")).toBe("claude-opus-5-5");
    expect(modelIdFromName("Sonnet 5.5 (1M context)")).toBe("claude-sonnet-5-5[1m]");
    expect(modelIdFromName(" Haiku 5 ")).toBe("claude-haiku-5");
  });
  it("aller-retour avec modelLabel", () => {
    for (const id of ["claude-opus-5-5", "claude-sonnet-4-6", "claude-haiku-5"]) expect(modelIdFromName(modelLabel(id))).toBe(id);
  });
  it("null si le nom n'a pas la forme attendue", () => {
    expect(modelIdFromName("Default (recommended)")).toBeNull();
    expect(modelIdFromName("")).toBeNull();
  });
});

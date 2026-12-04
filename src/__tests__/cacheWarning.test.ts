import { describe, expect, it } from "vitest";
import { cacheState, cacheWarningTokens, coldResumeCovers, contextTokens, formatRemaining, DEFAULT_CACHE_TTL_MS } from "../cacheWarning";

const MIN = 60_000;
const T0 = 1_700_000_000_000;

/** Dernière réponse à T0 : 180 k jetons de contexte (entrée + cache écrit + cache lu). */
function meta(over: Partial<{ usageAt: number | null; cacheTtlMs: number | null; read: number; noUsage: boolean }> = {}) {
  return {
    usage: over.noUsage ? null : { inputTokens: 10, cacheCreationInputTokens: 2_000, cacheReadInputTokens: over.read ?? 177_990, outputTokens: 500 },
    usageAt: over.usageAt === undefined ? T0 : over.usageAt,
    cacheTtlMs: over.cacheTtlMs === undefined ? null : over.cacheTtlMs,
  };
}

describe("cacheState", () => {
  it("rien sans réponse datée", () => {
    expect(cacheState(meta({ noUsage: true }), T0)).toBeNull();
    expect(cacheState(meta({ usageAt: null }), T0)).toBeNull();
  });

  it("chaud pendant 5 minutes par défaut, puis expiré", () => {
    expect(cacheState(meta(), T0 + 2 * MIN)).toEqual({ warm: true, remainingMs: 3 * MIN });
    expect(cacheState(meta(), T0 + DEFAULT_CACHE_TTL_MS)).toEqual({ warm: true, remainingMs: 0 });
    expect(cacheState(meta(), T0 + DEFAULT_CACHE_TTL_MS + 1)).toEqual({ warm: false });
  });

  it("suit la durée de vie relevée (une heure)", () => {
    expect(cacheState(meta({ cacheTtlMs: 60 * MIN }), T0 + 30 * MIN)).toEqual({ warm: true, remainingMs: 30 * MIN });
    expect(cacheState(meta({ cacheTtlMs: 60 * MIN }), T0 + 61 * MIN)).toEqual({ warm: false });
  });
});

describe("cacheWarningTokens", () => {
  const base = { threshold: 60_000, busy: false };

  it("prévient quand le cache a expiré sur un gros contexte", () => {
    expect(contextTokens(meta())).toBe(180_000);
    expect(cacheWarningTokens({ ...base, meta: meta(), now: T0 + 10 * MIN })).toBe(180_000);
  });

  it("ne prévient pas tant que le cache est chaud", () => {
    expect(cacheWarningTokens({ ...base, meta: meta(), now: T0 + 4 * MIN })).toBeNull();
    expect(cacheWarningTokens({ ...base, meta: meta({ cacheTtlMs: 60 * MIN }), now: T0 + 10 * MIN })).toBeNull();
  });

  it("ne prévient pas sous le seuil (strictement au-dessus, comme côté Rust)", () => {
    expect(cacheWarningTokens({ ...base, meta: meta({ read: 40_000 }), now: T0 + 10 * MIN })).toBeNull();
    expect(cacheWarningTokens({ ...base, threshold: 180_000, meta: meta(), now: T0 + 10 * MIN })).toBeNull();
    expect(cacheWarningTokens({ ...base, threshold: 179_999, meta: meta(), now: T0 + 10 * MIN })).toBe(180_000);
  });

  it("coupée par le réglage, pendant un hand off ou une review, et sans réponse", () => {
    const now = T0 + 10 * MIN;
    expect(cacheWarningTokens({ ...base, threshold: null, meta: meta(), now })).toBeNull();
    expect(cacheWarningTokens({ ...base, busy: true, meta: meta(), now })).toBeNull();
    expect(cacheWarningTokens({ ...base, meta: meta({ noUsage: true }), now })).toBeNull();
    expect(cacheWarningTokens({ ...base, meta: meta({ usageAt: null }), now })).toBeNull();
  });
});

describe("formatRemaining", () => {
  it("minutes arrondies au-dessus, secondes sous la minute", () => {
    expect(formatRemaining(3 * MIN)).toEqual({ n: 3, unit: "min" });
    expect(formatRemaining(2 * MIN + 1)).toEqual({ n: 3, unit: "min" });
    expect(formatRemaining(59_500)).toEqual({ n: 60, unit: "s" });
    expect(formatRemaining(0)).toEqual({ n: 0, unit: "s" });
  });
});

describe("coldResumeCovers", () => {
  it("bandeau « reprise sans cache » affiché, ou ignoré depuis la dernière réponse", () => {
    expect(coldResumeCovers(true, null, T0)).toBe(true);
    expect(coldResumeCovers(false, T0 + MIN, T0)).toBe(true);
    expect(coldResumeCovers(false, T0, T0)).toBe(true);
    // Ignoré avant une réponse plus récente, ou jamais : la règle « conversation ancienne » parle.
    expect(coldResumeCovers(false, T0 - 1, T0)).toBe(false);
    expect(coldResumeCovers(false, undefined, T0)).toBe(false);
  });
});

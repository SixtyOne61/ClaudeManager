// Tableau de bord d'usage (vue « Usage ») : calculs purs sur le rapport de usage_report
// (src-tauri/src/usage.rs). Les chiffres sont des jetons ; l'équivalent en dollars au tarif de
// l'API n'est qu'une indication (les forfaits ne facturent pas au jeton).

import type { ConversationUsage, DayUsage, Tokens } from "./api";

/** Date des tarifs ci-dessous : à mettre à jour avec eux. */
export const PRICES_DATE = "2026-11-03";

/** Tarif de l'API en dollars par million de jetons. */
export interface Price {
  input: number;
  output: number;
  /** Lecture du cache. */
  cacheRead: number;
  /** Écriture du cache (5 minutes : 1,25 × l'entrée ; 1 heure coûterait 2 ×). */
  cacheWrite: number;
}

const price = (input: number, output: number, cacheRead = input / 10): Price => ({
  input,
  output,
  cacheRead,
  cacheWrite: input * 1.25,
});

/**
 * Tarifs publics de l'API Anthropic, par préfixe d'identifiant de modèle (le plus long
 * l'emporte). Source : tarifs du 3 novembre 2026 ; un modèle absent n'a pas d'équivalent.
 */
export const PRICES: [prefix: string, price: Price][] = [
  ["claude-fable-5-2", price(8, 40, 0.2)],
  ["claude-mythos-5-2", price(8, 40, 0.2)],
  ["claude-fable-5", price(10, 50)],
  ["claude-mythos-5", price(10, 50)],
  ["claude-opus-5-5", price(4, 20, 0.2)],
  ["claude-opus-5", price(5, 25)],
  ["claude-opus-4", price(5, 25)],
  ["claude-sonnet-5", price(2, 10, 0.1)],
  ["claude-sonnet-4", price(3, 15)],
  ["claude-haiku-5", price(0.1, 0.5, 0.01)],
  ["claude-haiku-4", price(1, 5)],
];

/** Tarif d'un modèle, ou null s'il est inconnu. */
export function priceOf(model: string): Price | null {
  let best: [string, Price] | null = null;
  for (const entry of PRICES) {
    if (model.startsWith(entry[0]) && (!best || entry[0].length > best[0].length)) best = entry;
  }
  return best?.[1] ?? null;
}

/** Équivalent en dollars au tarif de l'API, ou null si le modèle est inconnu. */
export function costOf(t: Tokens, model: string): number | null {
  const p = priceOf(model);
  if (!p) return null;
  return (t.input * p.input + t.cacheWrite * p.cacheWrite + t.cacheRead * p.cacheRead + t.output * p.output) / 1e6;
}

/** Somme des équivalents connus d'une liste (modèle, jetons). */
export function costOfModels(models: { model: string; tokens: Tokens }[]): number {
  return models.reduce((sum, m) => sum + (costOf(m.tokens, m.model) ?? 0), 0);
}

export const ZERO: Tokens = { input: 0, cacheWrite: 0, cacheRead: 0, output: 0 };

export function addTokens(a: Tokens, b: Tokens): Tokens {
  return { input: a.input + b.input, cacheWrite: a.cacheWrite + b.cacheWrite, cacheRead: a.cacheRead + b.cacheRead, output: a.output + b.output };
}

/** Jetons relus sans cache : entrée + cache écrit (plein tarif ou plus). */
export const rereadOf = (t: Tokens) => t.input + t.cacheWrite;
export const totalOf = (t: Tokens) => t.input + t.cacheWrite + t.cacheRead + t.output;

/** Taux de cache : lu / (lu + écrit + entrée), entre 0 et 1 ; null sans jeton lu. */
export function cacheRate(t: Tokens): number | null {
  const all = t.cacheRead + t.cacheWrite + t.input;
  return all > 0 ? t.cacheRead / all : null;
}

/** Date locale AAAA-MM-JJ (même format que le backend). */
export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * Période des `days` derniers jours, aujourd'hui compris : début (minuit local, ms) de chacun,
 * pour le backend, sa clé AAAA-MM-JJ, et la fin de la période (minuit demain). Un jour n'a pas
 * toujours 24 h (changement d'heure) : chaque minuit est calculé dans le calendrier local.
 */
export function periodBounds(days: number, now = new Date()): { starts: number[]; to: number; keys: string[] } {
  const midnight = (i: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1) + i);
  const dates = Array.from({ length: days }, (_, i) => midnight(i));
  return { starts: dates.map((d) => d.getTime()), to: midnight(days).getTime(), keys: dates.map(dayKey) };
}

/** Un jour du rapport avec sa clé AAAA-MM-JJ. */
export type KeyedDay = DayUsage & { day: string };

/** Associe à chaque clé de la période le jour du rapport de même rang (zéro s'il manque). */
export function fillDays(days: DayUsage[], keys: string[]): KeyedDay[] {
  return keys.map((day, i) => ({ day, ...(days[i] ?? { tokens: ZERO, subagents: ZERO }) }));
}

/** Une ligne de classement : jetons, part des sous-agents et équivalent au tarif de l'API. */
export interface UsageRow {
  key: string;
  tokens: Tokens;
  subagents: Tokens;
  cost: number;
}

/** Les `n` conversations les plus coûteuses (équivalent au tarif de l'API, puis jetons). */
export function topConversations(list: ConversationUsage[], n = 10): (ConversationUsage & { cost: number })[] {
  return list
    .map((c) => ({ ...c, cost: costOfModels(c.models) }))
    .sort((a, b) => b.cost - a.cost || totalOf(b.tokens) - totalOf(a.tokens))
    .slice(0, n);
}

function rank(rows: Map<string, UsageRow>): UsageRow[] {
  return [...rows.values()].sort((a, b) => b.cost - a.cost || totalOf(b.tokens) - totalOf(a.tokens));
}

/** Totaux par projet, le plus coûteux d'abord. */
export function byProject(list: ConversationUsage[]): UsageRow[] {
  const rows = new Map<string, UsageRow>();
  for (const c of list) {
    const r = rows.get(c.projectKey) ?? { key: c.projectKey, tokens: ZERO, subagents: ZERO, cost: 0 };
    rows.set(c.projectKey, {
      ...r,
      tokens: addTokens(r.tokens, c.tokens),
      subagents: addTokens(r.subagents, c.subagents),
      cost: r.cost + costOfModels(c.models),
    });
  }
  return rank(rows);
}

/** Totaux par modèle, le plus coûteux d'abord (pas de détail des sous-agents par modèle). */
export function byModel(list: ConversationUsage[]): UsageRow[] {
  const rows = new Map<string, UsageRow>();
  for (const c of list) {
    for (const m of c.models) {
      const r = rows.get(m.model) ?? { key: m.model, tokens: ZERO, subagents: ZERO, cost: 0 };
      rows.set(m.model, { ...r, tokens: addTokens(r.tokens, m.tokens), cost: r.cost + (costOf(m.tokens, m.model) ?? 0) });
    }
  }
  return rank(rows);
}

/** Totaux de la période (somme des jours). */
export function periodTotals(days: DayUsage[]): { tokens: Tokens; subagents: Tokens } {
  return days.reduce(
    (acc, d) => ({ tokens: addTokens(acc.tokens, d.tokens), subagents: addTokens(acc.subagents, d.subagents) }),
    { tokens: ZERO, subagents: ZERO },
  );
}

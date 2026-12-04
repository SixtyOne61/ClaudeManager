// Cache de prompt encore chaud (voir .scratch/couts-tokens, ADR 0003) : fonctions pures.
//
// Claude Code met le contexte de la conversation en cache pour 5 minutes ou une heure (durée
// lue dans `usage.cache_creation` du `.jsonl`, voir `conversation::cache_ttl_ms`). Au-delà,
// le message suivant relit tout le contexte au plein tarif.
//
// - cacheState(meta, now)        cache chaud (temps restant) ou expiré, null sans réponse
// - contextTokens(meta)          contexte de la dernière réponse (entrée + cache écrit + lu)
// - cacheWarningTokens(input)    alerte avant envoi : jetons qui seront relus sans cache, ou null
// - formatRemaining(ms)          « 3 min », « 45 s » : compte à rebours de la pastille
// - coldResumeCovers(…)          la règle « reprise sans cache » a déjà proposé le hand off

import type { ConversationMeta } from "./conversation";

/** Durée de vie supposée tant qu'aucune écriture en cache n'a été lue (même règle que
 *  `cache_ttl_ms` côté Rust, qui fournit sinon la valeur). */
export const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

/** Seuil par défaut de l'alerte, en jetons (même valeur que `DEFAULT_CACHE_ALERT_TOKENS`
 *  dans config.rs et `LARGE_CONTEXT_TOKENS` dans skills.rs), et bornes du réglage. */
export const DEFAULT_CACHE_ALERT_TOKENS = 60_000;
export const CACHE_ALERT_TOKENS_MIN = 10_000;
export const CACHE_ALERT_TOKENS_MAX = 1_000_000;

type CacheMeta = Pick<ConversationMeta, "usage" | "usageAt" | "cacheTtlMs">;

export type CacheState = { warm: true; remainingMs: number } | { warm: false };

/** Contexte de la dernière réponse, en jetons (null sans réponse). */
export function contextTokens(meta: Pick<ConversationMeta, "usage">): number | null {
  const u = meta.usage;
  return u ? u.inputTokens + u.cacheCreationInputTokens + u.cacheReadInputTokens : null;
}

/** État du cache : chaud (temps restant) ou expiré ; null tant qu'il n'y a pas de réponse
 *  datée. Expiré au-delà de la durée de vie, comme `cache_expired_on_large` (strictement plus). */
export function cacheState(meta: CacheMeta, now: number): CacheState | null {
  if (meta.usageAt == null || !meta.usage) return null;
  const remainingMs = meta.usageAt + (meta.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS) - now;
  return remainingMs >= 0 ? { warm: true, remainingMs } : { warm: false };
}

export interface CacheWarningInput {
  meta: CacheMeta;
  now: number;
  /** Seuil en jetons ; null : alerte coupée (réglage, ou « Ne plus prévenir » pour la conversation). */
  threshold: number | null;
  /** Boucle de review ou hand off en cours : jamais d'alerte. */
  busy: boolean;
}

/**
 * Faut-il prévenir avant d'envoyer ? Oui si le cache a probablement expiré et que le contexte
 * dépasse le seuil : renvoie alors le nombre de jetons qui seront relus sans cache, sinon null.
 */
export function cacheWarningTokens({ meta, now, threshold, busy }: CacheWarningInput): number | null {
  if (busy || threshold == null) return null;
  const state = cacheState(meta, now);
  if (!state || state.warm) return null;
  const tokens = contextTokens(meta);
  return tokens != null && tokens > threshold ? tokens : null;
}

/** Compte à rebours : minutes arrondies au-dessus (« 3 min »), secondes sous la minute. */
export function formatRemaining(ms: number): { n: number; unit: "min" | "s" } {
  if (ms >= 60_000) return { n: Math.ceil(ms / 60_000), unit: "min" };
  return { n: Math.max(0, Math.ceil(ms / 1000)), unit: "s" };
}

/**
 * Règle « conversation ancienne » (à la première frappe) : se tait si la règle « reprise sans
 * cache » a déjà proposé le hand off pour la même pause, son bandeau étant affiché (`shown`) ou
 * ignoré depuis la dernière réponse (`dismissedAt` ≥ `lastReplyAt`). Une seule proposition par
 * reprise ; la carte avant envoi reste le dernier garde-fou.
 */
export function coldResumeCovers(shown: boolean, dismissedAt: number | null | undefined, lastReplyAt: number): boolean {
  return shown || (dismissedAt != null && dismissedAt >= lastReplyAt);
}

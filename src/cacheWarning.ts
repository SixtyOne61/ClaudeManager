// Cache de prompt encore chaud (voir .scratch/couts-tokens, ADR 0003) : fonctions pures.
//
// Claude Code met le contexte de la conversation en cache pour 5 minutes ou une heure (durée
// lue dans `usage.cache_creation` du `.jsonl`, voir `conversation::cache_ttl_ms`). Au-delà,
// le message suivant relit tout le contexte au plein tarif.
//
// - cacheState(meta, now)        cache chaud (temps restant) ou expiré, null sans réponse
// - contextTokens(meta)          contexte de la dernière réponse (entrée + cache écrit + lu)
// - cacheWarningTokens(input)    alerte avant envoi : jetons qui seront relus sans cache, ou null
// - cacheAlertTokens(pct, window) seuil de l'alerte en jetons (pourcentage de la fenêtre)
// - formatRemaining(ms)          « 3 min », « 45 s » : compte à rebours de la pastille

import type { ConversationMeta } from "./conversation";

/** Durée de vie supposée tant qu'aucune écriture en cache n'a été lue (même règle que
 *  `cache_ttl_ms` côté Rust, qui fournit sinon la valeur). */
export const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;

/** Seuil par défaut de l'alerte, en pourcentage du contexte (même valeur que
 *  `DEFAULT_CACHE_ALERT_PERCENT` dans config.rs), et bornes du réglage. */
export const DEFAULT_CACHE_ALERT_PERCENT = 30;
export const CACHE_ALERT_PERCENT_MIN = 5;
export const CACHE_ALERT_PERCENT_MAX = 95;
/** Fenêtre supposée quand ni la ligne d'état ni le modèle ne la donnent (même valeur que
 *  `FALLBACK_CONTEXT_WINDOW` dans suggestions.rs). */
export const FALLBACK_CONTEXT_WINDOW = 200_000;

/** Seuil de l'alerte en jetons : `percent` % de la fenêtre de contexte (200 k si inconnue),
 *  comme `cache_alert_tokens` dans suggestions.rs. */
export function cacheAlertTokens(percent: number, window: number | null | undefined): number {
  return Math.floor(((window ?? FALLBACK_CONTEXT_WINDOW) * percent) / 100);
}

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

// Limite d'utilisation du forfait : quand reprendre une conversation qu'elle a arrêtée. Calculs purs,
// communs à la file du Chantier et aux tâches planifiées (la reprise elle-même : src/limitResume.ts).
//
// - limitResumeAt(limits, now)   remise à zéro de la limite atteinte
// - limitWait(resetAt, now)      attente qui en découle

import type { UsageLimits } from "./api";

/** Nouvel essai quand l'heure de remise à zéro est inconnue. */
export const LIMIT_RETRY_MS = 15 * 60_000;
/** Marge après la remise à zéro annoncée. */
export const LIMIT_MARGIN_MS = 60_000;

/**
 * Remise à zéro de la limite atteinte (ms) : la plus tardive des fenêtres pleines (5 h,
 * hebdomadaire). null : aucune fenêtre pleine connue, ou remise à zéro déjà passée (relevé
 * trop ancien).
 */
export function limitResumeAt(limits: UsageLimits | null | undefined, now: number): number | null {
  const full = [limits?.fiveHour, limits?.sevenDay].filter((w) => !!w && w.usedPercentage >= 99.5);
  if (full.length === 0) return null;
  const at = Math.max(...full.map((w) => w!.resetsAt * 1000));
  return at > now ? at : null;
}

/** `until` : heure de reprise (ms) ; `known` : remise à zéro connue (sinon nouvel essai). */
export interface LimitWait {
  until: number;
  known: boolean;
}

export function limitWait(resetAt: number | null, now: number): LimitWait {
  return resetAt !== null && resetAt > now ? { until: resetAt + LIMIT_MARGIN_MS, known: true } : { until: now + LIMIT_RETRY_MS, known: false };
}

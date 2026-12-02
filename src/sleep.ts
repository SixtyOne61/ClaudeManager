// Mise en veille des onglets inactifs (réglage « Affichage », activé par défaut).
// Un onglet en arrière-plan dont l'agent attend simplement le prochain message depuis un
// certain temps voit son processus `claude` arrêté (environ 200 Mo chacun) ; il est relancé
// avec `claude --resume` dès que l'onglet est réaffiché. La décision est prise dans
// TerminalView ; ce module ne fait que retenir quelles conversations dorment, pour l'onglet.
//
// - sleepDelayMs(config)        délai avant la mise en veille, ou null si le réglage est coupé
// - inActiveHub(config, id)      conversation membre d'un hub non archivé (jamais mise en veille :
//                               elle ne recevrait plus les messages des autres, ADR 0002)
// - setAsleep(id, asleep)       note l'état de veille d'une conversation
// - useAsleep()                 conversations en veille (composants React)

import { useSyncExternalStore } from "react";
import type { Config } from "./api";

/** Délai par défaut, en minutes. */
export const SLEEP_MINUTES_DEFAULT = 30;
export const SLEEP_MINUTES_MIN = 5;
export const SLEEP_MINUTES_MAX = 24 * 60;

/** Délai avant la mise en veille d'un onglet inactif, ou null si le réglage est coupé. */
export function sleepDelayMs(config: Config | null | undefined): number | null {
  if (!config || config.sleepIdleTabs === false) return null;
  const m = config.sleepIdleMinutes ?? SLEEP_MINUTES_DEFAULT;
  return Math.min(SLEEP_MINUTES_MAX, Math.max(SLEEP_MINUTES_MIN, m)) * 60_000;
}

/** Membre d'un hub non archivé : les autres conversations lui écrivent, elle doit rester lancée. */
export function inActiveHub(config: Config | null | undefined, sessionId: string): boolean {
  return !!config?.hubs?.some((h) => !h.archived && h.members.some((m) => m.conversationId === sessionId));
}

let asleep: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export function setAsleep(sessionId: string, value: boolean) {
  if (asleep.has(sessionId) === value) return;
  const next = new Set(asleep);
  if (value) next.add(sessionId);
  else next.delete(sessionId);
  asleep = next;
  listeners.forEach((f) => f());
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

/** Conversations dont l'onglet est en veille. */
export function useAsleep(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => asleep);
}

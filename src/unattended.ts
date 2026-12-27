// Suivi d'une conversation que l'app a lancée sans surveillance : ticket d'une file du Chantier
// (src/modules/chantier/queueRunner.ts), exécution d'une tâche planifiée
// (src/modules/scheduledTasks/runner.ts). Traduit ses changements d'état en évènements ; chaque
// module décide quoi en faire. Ne tape jamais rien dans la conversation.
//
// - createFollower()   un suivi, avec ses propres délais ; `stop` les annule tous

import { activityDisplay, getActivity, type Activity } from "./activity";
import { isTerminalRunning } from "./pty";

/** Après la fin d'un tour, délai avant de conclure (écriture des fichiers). */
export const TURN_SETTLE_MS = 2_500;
/** Conversation fermée : délai avant de conclure (la suite d'un hand off peut la remplacer). */
const CLOSED_SETTLE_MS = 4_000;

interface Reactions {
  /** L'agent travaille (de nouveau). */
  working: () => void;
  /** Tour fini depuis `TURN_SETTLE_MS`, sans reprise entre-temps. Absent : fins de tour ignorées. */
  turnEnded?: () => void;
  /** Limite d'utilisation atteinte. */
  rateLimited: () => void;
  /** Tour interrompu par une autre erreur d'API. */
  turnError: () => void;
  /** Permission ou question en attente. */
  waitingUser: () => void;
  /** Fermée, et toujours fermée après `CLOSED_SETTLE_MS`. */
  closed: () => void;
}

export interface Follower {
  /** À appeler à chaque changement d'état de la conversation (`next` null : fermée). */
  react: (sessionId: string, next: Activity | null, on: Reactions) => void;
  /** Oublie la fin de tour en attente. */
  cancelTurn: (sessionId: string) => void;
  stop: () => void;
}

export function createFollower(): Follower {
  const turns = new Map<string, ReturnType<typeof setTimeout>>();
  const closing = new Set<ReturnType<typeof setTimeout>>();

  const cancelTurn = (sessionId: string) => {
    clearTimeout(turns.get(sessionId));
    turns.delete(sessionId);
  };

  const react = (sessionId: string, next: Activity | null, on: Reactions) => {
    if (!next) {
      cancelTurn(sessionId);
      const timer = setTimeout(() => {
        closing.delete(timer);
        if (!getActivity(sessionId) && !isTerminalRunning(sessionId)) on.closed();
      }, CLOSED_SETTLE_MS);
      closing.add(timer);
      return;
    }
    if (next.state === "running") {
      cancelTurn(sessionId);
      return on.working();
    }
    if (next.state !== "waiting") return;
    if (next.kind === "turn") {
      const { turnEnded } = on;
      if (!turnEnded) return;
      cancelTurn(sessionId);
      const timer = setTimeout(() => {
        turns.delete(sessionId);
        turnEnded();
      }, TURN_SETTLE_MS);
      turns.set(sessionId, timer);
    } else if (next.kind === "error") {
      if (next.detail === "rate_limit") on.rateLimited();
      else on.turnError();
    } else if (activityDisplay(next) === "action") on.waitingUser();
  };

  return {
    react,
    cancelTurn,
    stop: () => {
      for (const timer of [...turns.values(), ...closing]) clearTimeout(timer);
      turns.clear();
      closing.clear();
    },
  };
}

// Reprise d'une conversation arrêtée par la limite d'utilisation, commune à la file du Chantier
// (src/modules/chantier/queueRunner.ts) et aux tâches planifiées (src/modules/scheduledTasks/runner.ts).
// Chacune décide quand elle attend, et quoi faire du résultat.
//
// Le menu de la limite est reconnu à l'écran puis fermé, jamais à l'aveugle : écran illisible ou
// boîte inconnue → rien n'est tapé.
//
// - registerScreen(id, read)                 lignes visibles du terminal d'une conversation (TerminalView)
// - resumeLimited(id, message, isWaiting)    ferme le menu et envoie `message` à cette conversation
// - createLimitTimers(resume)                une minuterie par attente en cours

import { api } from "./api";
import { sleep } from "./async";
import { sendMessage } from "./conversation";
import { isTerminalRunning, writeToTerminal } from "./pty";
import { ESC } from "./screen";
import { answerKeys, parseConfirmPrompt } from "./terminalPrompt";
import { LIMIT_RETRY_MS, limitResumeAt, limitWait } from "./usageLimit";

/** Après avoir fermé le menu de la limite, délai avant de relire l'écran. */
const MENU_SETTLE_MS = 1_500;

const screens = new Map<string, () => string[]>();

/** Renvoie le retrait. */
export function registerScreen(sessionId: string, read: () => string[]): () => void {
  screens.set(sessionId, read);
  return () => {
    if (screens.get(sessionId) === read) screens.delete(sessionId);
  };
}

type LimitResume =
  /** Message envoyé. */
  | { kind: "sent" }
  /** Arrêtée, mise en pause ou repartie entre-temps : rien à faire. */
  | { kind: "moved" }
  /** Conversation fermée. */
  | { kind: "closed" }
  /** Limite encore atteinte, ou envoi impossible : nouvelle attente. */
  | { kind: "retry"; until: number; known: boolean }
  /** Boîte non reconnue ou écran illisible : à l'utilisateur. */
  | { kind: "menuUnknown" };

/** `isWaiting` : l'appelant attend toujours la limite (relu après chaque délai). */
export async function resumeLimited(id: string, message: string, isWaiting: () => boolean): Promise<LimitResume> {
  if (!isTerminalRunning(id)) return { kind: "closed" };
  // Remise à zéro repoussée (fenêtre hebdomadaire pleine, relevé plus récent) : nouvelle attente.
  const now = Date.now();
  const later = limitResumeAt(await api.usageLimits().catch(() => null), now);
  if (!isWaiting()) return { kind: "moved" };
  if (later !== null) return { kind: "retry", ...limitWait(later, now) };
  // Aucun terminal affiché pour cette conversation : impossible de savoir si le menu est ouvert.
  const read = screens.get(id);
  if (!read) return menuUnknown(null);
  const box = parseConfirmPrompt(read());
  if (box) {
    const wait = box.options.findIndex((o) => /wait/i.test(o));
    if (!/limit/i.test([box.title, ...box.details, ...box.options].join(" "))) return menuUnknown(box.title);
    await writeToTerminal(id, wait >= 0 ? answerKeys(box, wait) : ESC).catch(() => {});
    await sleep(MENU_SETTLE_MS);
    if (!isWaiting()) return { kind: "moved" };
    const still = parseConfirmPrompt(read());
    if (still) return menuUnknown(still.title);
  }
  try {
    await sendMessage(id, message);
    return { kind: "sent" };
  } catch {
    return { kind: "retry", until: Date.now() + LIMIT_RETRY_MS, known: false };
  }
}

function menuUnknown(title: string | null): LimitResume {
  console.warn(
    title !== null
      ? `[ClaudeManager] Reprise après la limite : boîte non reconnue (« ${title} »).`
      : "[ClaudeManager] Reprise après la limite : écran de la conversation illisible.",
  );
  return { kind: "menuUnknown" };
}

export interface LimitTimers {
  /** Attentes en cours : clé → heure de reprise. Les autres minuteries sont annulées. */
  sync: (waiting: Map<string, number>) => void;
  stop: () => void;
}

export function createLimitTimers(resume: (key: string) => void): LimitTimers {
  const timers = new Map<string, { until: number; timer: ReturnType<typeof setTimeout> }>();
  const sync = (waiting: Map<string, number>) => {
    for (const [key, { until, timer }] of timers) {
      if (waiting.get(key) === until) continue;
      clearTimeout(timer);
      timers.delete(key);
    }
    for (const [key, until] of waiting) {
      if (!timers.has(key)) timers.set(key, { until, timer: setTimeout(() => resume(key), Math.max(0, until - Date.now())) });
    }
  };
  return { sync, stop: () => sync(new Map()) };
}

// Remplissage du contexte affiché dans le pied de la conversation.
//
// Depuis Claude Code 2.1.33x, le `used_percentage` de la ligne d'état (repris par le bandeau
// de hand off, voir src-tauri/src/context.rs) est compté sur la fenêtre d'auto-compact, comme
// `/context`, et non sur `context_window_size` (constaté : 400 k sur 1 M pour Opus 5.5).
// Le pied reprend donc ce pourcentage : s'il porte sur la même réponse (mêmes jetons), tel
// quel ; sinon (nouvelle réponse pas encore relevée), rapporté à la fenêtre d'auto-compact
// qu'il permet de déduire. Sans relevé de jetons (ancienne version), jetons / fenêtre.

import type { ContextInfo } from "./suggestions";

export interface ContextFill {
  /** Part du contexte utilisée, de 0 à 100 (null : fenêtre inconnue). */
  percent: number | null;
  /** Fenêtre de contexte du modèle (relevée par la ligne d'état, sinon devinée par modèle). */
  window: number | null;
  /** Fenêtre d'auto-compact déduite du relevé, sur laquelle porte `percent` (null : pourcentage
   *  rapporté à `window`). */
  autoCompactWindow: number | null;
}

/** `used` : jetons d'entrée de la dernière réponse (`.jsonl`) ; `reading` : dernier relevé de
 *  la ligne d'état ; `modelWindow` : fenêtre devinée d'après le modèle. */
export function contextFill(used: number, reading: ContextInfo | undefined, modelWindow: number | null): ContextFill {
  const window = reading?.contextWindowSize ?? modelWindow;
  if (reading?.tokens && reading.usedPercentage > 0) {
    const auto = (reading.tokens * 100) / reading.usedPercentage;
    const percent = reading.tokens === used ? reading.usedPercentage : Math.min(100, (used / auto) * 100);
    return { percent, window, autoCompactWindow: auto };
  }
  return { percent: window ? Math.min(100, (used / window) * 100) : null, window, autoCompactWindow: null };
}

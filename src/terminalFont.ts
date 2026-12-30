// Taille du texte du terminal intégré (réglage « Affichage »). Bornée : trop grand, Claude Code
// n'aurait plus la place d'afficher ses boîtes, que l'app lit à l'écran (ADR 0008). Dans une
// petite fenêtre, une taille agrandie est réduite pour la même raison (fittingFontSize). Appliquée
// par TerminalView ; les petits terminaux (blocs exécutés, connexion) gardent la leur.

import type { Config } from "./api";
import { clampInt } from "./util";

export const TERMINAL_FONT_MIN = 10;
export const TERMINAL_FONT_MAX = 20;
/** Taille par défaut (config.rs) : jamais réduite, la place manquante vient alors de la fenêtre. */
const FONT_DEFAULT = 13;

/** Place gardée à Claude Code quand le texte est agrandi : à 43 × 12 (taille 20 dans la plus
 *  petite fenêtre), la question d'une boîte de permission sortait de l'écran. */
const MIN_COLS = 70;
const MIN_ROWS = 18;

export function terminalFontSize(config: Config): number {
  return clampInt(config.terminalFontSize, TERMINAL_FONT_MIN, TERMINAL_FONT_MAX);
}

/**
 * Taille à appliquer : `wanted`, réduite tant que le terminal n'a pas la place minimale.
 * `measure` : colonnes et lignes à une taille donnée (undefined : pas mesurable).
 */
export function fittingFontSize(wanted: number, measure: (size: number) => { cols: number; rows: number } | undefined): number {
  for (let size = wanted; size > FONT_DEFAULT; size--) {
    const d = measure(size);
    if (!d || (d.cols >= MIN_COLS && d.rows >= MIN_ROWS)) return size;
  }
  return Math.min(wanted, FONT_DEFAULT);
}

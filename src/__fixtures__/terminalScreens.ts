// Écrans et sorties du terminal de Claude Code, pour les tests des lectures d'écran
// (`terminalPrompt.ts`, `permissionMode.ts`).
//
// Provenance : reconstitués d'après les formats relevés dans les sessions réelles et cités
// dans le code (`ConversationFooter.tsx`, `terminalPrompt.ts`, `devMock.ts`), pas encore copiés
// octet pour octet d'une session. Quand Claude Code change d'affichage, remplacer ou ajouter
// ici une copie réelle (sortie brute du pty, séquences ANSI comprises) et garder l'ancienne si
// d'anciennes versions restent en usage.

const ESC = "\x1b";

/** Boîte « Switch model? » affichée par `/model` en cours de conversation (lignes d'écran). */
export const SWITCH_MODEL_SCREEN = [
  "────────────────────────────────────────",
  "  Switch model?",
  "  Your next response will be slower and use more tokens",
  "  ❯ 1. Yes, switch to Opus 5.5",
  "    2. No, go back",
  "  Enter to confirm · Esc to cancel",
];

/** Bas de l'écran sous la zone de saisie, tel que le pty l'envoie (couleurs, effacements). */
const footer = (indicator: string) =>
  `${ESC}[2K${ESC}[1G${ESC}[38;2;153;153;153m${indicator}${ESC}[39m${ESC}[K\r\n`;

/** Sortie après un Maj+Tab vers « accepter les modifications ». */
export const OUTPUT_ACCEPT_EDITS = `${ESC}[?25l${ESC}[3A${footer("  ⏵⏵ accept edits on (shift+tab to cycle)")}${ESC}[?25h`;
/** Sortie après un Maj+Tab vers le mode plan. */
export const OUTPUT_PLAN = `${ESC}[?25l${ESC}[3A${footer("  ⏸ plan mode on (shift+tab to cycle)")}${ESC}[?25h`;
/** Sortie après un Maj+Tab vers le mode auto. */
export const OUTPUT_AUTO = `${ESC}[3A${footer("  ⏵⏵ auto mode on (shift+tab to cycle)")}`;
/** Sortie avec le mode « contourner les permissions ». */
export const OUTPUT_BYPASS = `${ESC}[3A${footer("  ⏵⏵ bypass permissions on (shift+tab to cycle)")}`;
/** Retour au mode normal : pas d'indicateur, seulement l'aide des raccourcis. */
export const OUTPUT_DEFAULT = `${ESC}[?25l${ESC}[3A${footer("  ? for shortcuts")}${ESC}[?25h`;
/** Une ligne de réponse de Claude, sans rapport avec le mode. */
export const OUTPUT_REPLY = `${ESC}[1G● Je lance les tests.${ESC}[K\r\n`;

// Mode de permission lu dans la sortie du terminal de Claude Code : l'indicateur affiché sous
// sa zone de saisie (« ⏵⏵ accept edits on (shift+tab to cycle) »). Claude Code n'écrit le
// mode dans le `.jsonl` qu'avec le message suivant ; le pied de conversation
// (`ConversationFooter`) s'appuie donc sur cette lecture juste après un Maj+Tab.
// Fonctions pures, testées dans `src/__tests__/permissionMode.test.ts`.

import { plainText } from "./activityLine";

/** Indicateur affiché par Claude Code sous sa zone de saisie → mode. */
const INDICATORS: [RegExp, string][] = [
  [/accept edits/i, "acceptEdits"],
  [/plan mode/i, "plan"],
  [/auto mode/i, "auto"],
  [/bypass permissions/i, "bypassPermissions"],
  [/don.t ask/i, "dontAsk"],
  [/manual mode/i, "default"],
];
const INDICATOR_RE = /(accept edits|plan mode|auto mode|bypass permissions|don.t ask|manual mode) on\s*\(shift\+tab/gi;
/** Après un Maj+Tab, l'absence d'indicateur avec « ? for shortcuts » signifie le mode normal. */
const SHORTCUTS_RE = /\? for shortcuts/i;

/** Dernier mode annoncé par le terminal dans `text`, ou null. */
export function modeFromTerminal(text: string): string | null {
  const all = [...plainText(text).matchAll(INDICATOR_RE)];
  const last = all[all.length - 1]?.[1];
  if (!last) return null;
  return INDICATORS.find(([re]) => re.test(last))?.[1] ?? null;
}

/**
 * Mode lu dans la sortie récente du terminal. `afterCycle` : un Maj+Tab vient d'être envoyé ;
 * le mode normal n'a pas d'indicateur, il est alors reconnu à « ? for shortcuts ».
 */
export function modeFromOutput(text: string, afterCycle: boolean): string | null {
  const mode = modeFromTerminal(text);
  if (mode) return mode;
  return afterCycle && SHORTCUTS_RE.test(plainText(text)) ? "default" : null;
}

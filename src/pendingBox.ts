// Boîte de Claude Code encore ouverte au moment d'un envoi (permission, questions, menu) : le
// texte collé serait ignoré et l'Entrée validerait l'option surlignée, en général « Yes »
// (ADR 0008). L'état connu ne suffit pas à l'exclure : l'écran est relu avant chaque envoi, d'où
// qu'il vienne (`sendMessage`, src/conversation.ts).
//
// Une boîte prend la place de la zone de saisie de Claude Code : tant que celle-ci est à l'écran,
// une liste numérotée ou une boîte citée dans une réponse ne compte pas.
//
// - registerScreen(id, read, onBox)  écran d'une conversation affichée ou en arrière-plan (TerminalView)
// - readScreen(id)                   ses lignes visibles (null : aucun terminal monté)
// - boxOnScreen(lignes)              une boîte attend une réponse
// - assertNoBox(id)                  lève PendingBoxError, et fait revenir la carte ou le terminal

import { getActivity, isAwaitingPermission } from "./activity";
import { t } from "./i18n";
import { unframe } from "./screen";

/** Envoi refusé : une boîte attend la réponse de l'utilisateur. */
export class PendingBoxError extends Error {
  constructor() {
    super(t("conversation.boxPending"));
  }
}

interface Screen {
  read: () => string[];
  /** Un envoi vient d'être refusé : montrer la boîte à l'utilisateur. */
  onBox?: () => void;
}

const screens = new Map<string, Screen>();

/** Renvoie le retrait. */
export function registerScreen(sessionId: string, read: () => string[], onBox?: () => void): () => void {
  const screen = { read, onBox };
  screens.set(sessionId, screen);
  return () => {
    if (screens.get(sessionId) === screen) screens.delete(sessionId);
  };
}

export function readScreen(sessionId: string): string[] | null {
  return screens.get(sessionId)?.read() ?? null;
}

/** Trait au-dessus et au-dessous de la zone de saisie (il peut porter un nom). */
const RULE = /^\s*[╭┌╰└]?[─━]{8,}/;
const INPUT = /^\s*[❯›>](\s|$)/;
/** Option numérotée sous le curseur : « ❯ 1. Yes ». */
const CURSOR_OPTION = /^\s*[❯›>]\s*\d{1,2}[.)]\s/;
/** Pied d'une boîte sans numéros (« ❯ No, exit »). */
const BOX_FOOTER = /\besc to cancel\b/i;

/** Lignes sous la zone de saisie, ou tout l'écran si elle n'y est pas. */
function belowInput(lines: string[]): string[] {
  for (let i = lines.length - 1; i > 0; i--) {
    if (!INPUT.test(unframe(lines[i])) || !RULE.test(lines[i - 1])) continue;
    const end = lines.findIndex((l, k) => k > i && RULE.test(l));
    if (end >= 0) return lines.slice(end + 1);
  }
  return lines;
}

export function boxOnScreen(lines: string[]): boolean {
  return belowInput(lines).some((l) => CURSOR_OPTION.test(unframe(l)) || BOX_FOOTER.test(l));
}

export function assertNoBox(sessionId: string): void {
  const screen = screens.get(sessionId);
  const lines = screen?.read() ?? [];
  // Écran absent (conversation sans onglet) ou pas encore dessiné : reste l'état connu.
  const pending = lines.some((l) => l.trim()) ? boxOnScreen(lines) : isAwaitingPermission(getActivity(sessionId));
  if (!pending) return;
  screen?.onBox?.();
  throw new PendingBoxError();
}

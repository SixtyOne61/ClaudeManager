// Raccourcis clavier des onglets : onglet suivant ou précédent (Ctrl+Tab, Ctrl+Maj+Tab), fermer
// l'onglet (Ctrl+Maj+W), nouvelle conversation du projet courant (Ctrl+Maj+N). Fonctions pures ;
// l'écoute est dans App.tsx. Ctrl+W et Ctrl+N ne sont pas pris : ils restent au terminal.
// Sur Mac, ⌘ remplace Ctrl, sauf pour Tab : ⌘+Tab change d'application.

import { isMac, modKey } from "./util";
import { t } from "./i18n";

export type TabShortcut = "next" | "previous" | "close" | "new";

type Keys = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/** Raccourci d'onglet correspondant à la touche, ou null. */
export function tabShortcut(e: Keys, mac = isMac): TabShortcut | null {
  if (e.altKey) return null;
  if (e.key === "Tab") return e.ctrlKey && !e.metaKey ? (e.shiftKey ? "previous" : "next") : null;
  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || !e.shiftKey) return null;
  const key = e.key.toLowerCase();
  return key === "w" ? "close" : key === "n" ? "new" : null;
}

/**
 * Onglet voisin de `active` dans l'ordre affiché `ids`, en boucle. Le premier onglet de la barre
 * (null, la vue principale) en fait partie.
 */
export function neighbourTab(ids: string[], active: string | null, step: 1 | -1): string | null {
  const all = [null, ...ids];
  const i = Math.max(0, all.indexOf(active));
  return all[(i + step + all.length) % all.length];
}

/** Raccourci affiché avec Maj, dans la langue de l'interface (« Ctrl+Maj+W »). */
export const shiftShortcut = (key: string, mod = modKey) => t("app.palette.shiftShortcut", { mod, key });

/** Texte affiché d'un raccourci d'onglet (infobulles, palette). */
export function tabShortcutLabel(s: TabShortcut): string {
  switch (s) {
    case "next":
      return "Ctrl+Tab";
    case "previous":
      return shiftShortcut("Tab", "Ctrl");
    case "close":
      return shiftShortcut("W");
    case "new":
      return shiftShortcut("N");
  }
}

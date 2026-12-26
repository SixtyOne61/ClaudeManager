// Clic sur un lien d'un texte Markdown affiché. La fenêtre de l'app ne navigue jamais : les
// liens `http(s)` s'ouvrent dans le navigateur par défaut, les autres (fichiers, ancres,
// `javascript:`…) ne sont pas suivis.

import type { MouseEvent } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

export function onMarkdownClick(e: MouseEvent) {
  const a = (e.target as HTMLElement).closest("a");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href") ?? "";
  if (/^https?:\/\//i.test(href)) openUrl(href).catch(() => {});
}

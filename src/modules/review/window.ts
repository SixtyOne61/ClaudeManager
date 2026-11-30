// Fenêtre de diff d'une review : une vraie fenêtre Tauri (qu'on peut mettre sur un second
// écran), une par auteur, étiquetée `review-<auteur>` et chargée avec `?review=<auteur>` (voir
// src/main.tsx). La rouvrir la ramène au premier plan.

import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { t } from "../../i18n";

const label = (authorId: string) => `review-${authorId}`;

/** Identifiant de l'auteur si la page est une fenêtre de review, sinon null. */
export function reviewWindowAuthor(): string | null {
  return new URLSearchParams(window.location.search).get("review");
}

export async function openReviewWindow(authorId: string): Promise<void> {
  const existing = await WebviewWindow.getByLabel(label(authorId));
  if (existing) {
    await existing.unminimize().catch(() => {});
    await existing.setFocus().catch(() => {});
    return;
  }
  new WebviewWindow(label(authorId), {
    url: `index.html?review=${encodeURIComponent(authorId)}`,
    title: t("review.window.title"),
    width: 1360,
    height: 880,
    minWidth: 760,
    minHeight: 480,
    theme: "dark",
    backgroundColor: "#0f1115",
    center: true,
  });
}

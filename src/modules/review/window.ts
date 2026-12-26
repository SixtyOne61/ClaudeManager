// Fenêtre de diff d'une review : une par auteur, étiquetée `review-<auteur>` et chargée avec
// `?review=<auteur>` (voir src/appWindow.ts et src/main.tsx).

import { openAppWindow } from "../../appWindow";
import { t } from "../../i18n";

/** Identifiant de l'auteur si la page est une fenêtre de review, sinon null. */
export function reviewWindowAuthor(): string | null {
  return new URLSearchParams(window.location.search).get("review");
}

export async function openReviewWindow(authorId: string): Promise<void> {
  await openAppWindow(`review-${authorId}`, { review: authorId }, t("review.window.title"));
}

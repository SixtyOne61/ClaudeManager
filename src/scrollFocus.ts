// Faire défiler jusqu'à un élément et le mettre en évidence un instant (classe `search-focused`).

import { useEffect } from "react";

/** Fait défiler jusqu'à `el` et le met en évidence un instant. */
export function scrollAndFlash(el: HTMLElement) {
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.classList.remove("search-focused");
  void el.offsetWidth; // relance l'animation si elle était en cours
  el.classList.add("search-focused");
  setTimeout(() => el.classList.remove("search-focused"), 2500);
}

/** Fait défiler jusqu'à la ligne `[data-session-id]` de la conversation trouvée par la
 *  recherche globale et la met en évidence. */
export function useScrollToFocus(focus: { sessionId: string } | null | undefined) {
  useEffect(() => {
    if (!focus) return;
    // Après le rendu de la liste (le filtre de recherche du projet vient d'être vidé).
    const t = setTimeout(() => {
      const el = document.querySelector<HTMLElement>(`[data-session-id="${CSS.escape(focus.sessionId)}"]`);
      if (el) scrollAndFlash(el);
    }, 50);
    return () => clearTimeout(t);
  }, [focus]);
}

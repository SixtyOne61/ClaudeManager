// Fenêtres surgissantes (menus, sélecteur de couleur) : fermeture au clic à l'extérieur ou sur Échap.

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Tant que `active`, appelle `onDismiss` sur un clic hors de `ref` ou sur Échap.
 * `capture` : le clic est vu avant les gestionnaires qui arrêtent sa propagation.
 */
export function useDismiss(ref: React.RefObject<HTMLElement | null>, active: boolean, onDismiss: () => void, capture = false) {
  useEffect(() => {
    if (!active) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onDismiss();
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onDismiss();
    document.addEventListener("mousedown", onDown, capture);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown, capture);
      document.removeEventListener("keydown", onKey);
    };
  }, [ref, active, onDismiss, capture]);
}

/** État ouvert / fermé d'une fenêtre surgissante, refermée au clic hors de `ref` ou sur Échap. */
export function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useDismiss(ref, open, useCallback(() => setOpen(false), []));
  return { open, setOpen, ref };
}

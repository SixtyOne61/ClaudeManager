// Menu contextuel (clic droit) affiché à la position du pointeur : conversation de la barre
// latérale, onglet de conversation. Se ferme au clic sur un élément, au clic à l'extérieur,
// sur Échap, au défilement ou quand la fenêtre perd le focus.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useDismiss } from "../usePopover";

export interface MenuPosition {
  x: number;
  y: number;
}

export function ContextMenu({ at, onClose, children }: { at: MenuPosition; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);

  // Reste dans la fenêtre (près des bords droit et bas), même si un élément s'ajoute après coup.
  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    const place = () => {
      const r = menu.getBoundingClientRect();
      setPos({ x: Math.max(4, Math.min(at.x, window.innerWidth - r.width - 4)), y: Math.max(4, Math.min(at.y, window.innerHeight - r.height - 4)) });
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(menu);
    return () => resized.disconnect();
  }, [at]);

  useDismiss(ref, true, onClose, true);
  useEffect(() => {
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    document.addEventListener("scroll", onClose, true);
    return () => {
      window.removeEventListener("blur", onClose);
      window.removeEventListener("resize", onClose);
      document.removeEventListener("scroll", onClose, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      className="popover menu context-menu"
      role="menu"
      style={{ left: pos.x, top: pos.y }}
      // Les évènements d'un portail remontent l'arbre React : ils ne doivent pas atteindre la
      // ligne ou l'onglet qui a ouvert le menu (ouverture, glisser-déposer).
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onAuxClick={(e) => e.stopPropagation()}
    >
      {children}
    </div>,
    document.body,
  );
}

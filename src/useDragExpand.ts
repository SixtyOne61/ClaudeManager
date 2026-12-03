// Dépliage au survol pendant un glisser-déposer : une section repliée sous le pointeur
// s'ouvre après un court délai pour qu'on puisse déposer dedans. Si le pointeur en sort sans
// avoir déposé, elle se replie. L'ouverture est locale (la configuration n'est pas touchée) :
// un dépôt qui range quelque chose dans la section la déplie pour de bon, ailleurs elle se referme.

import { useEffect, useRef, useState } from "react";
import type { Section } from "./api";
import { sectionParents } from "./sections";

const DELAY_MS = 450;

/**
 * Identifiants des sections repliées à afficher dépliées le temps du glisser-déposer. `skipId`
 * est la section glissée : elle et son contenu ne s'ouvrent pas.
 */
export function useDragExpand(active: boolean, sections: Section[], skipId: string | null): ReadonlySet<string> {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [hover, setHover] = useState<string | null>(null);
  const sectionsRef = useRef(sections);
  sectionsRef.current = sections;

  // Section la plus profonde sous le pointeur.
  useEffect(() => {
    if (!active) {
      setHover(null);
      setOpen((prev) => (prev.size ? new Set() : prev));
      return;
    }
    const onMove = (e: PointerEvent) => {
      const el = document
        .elementsFromPoint(e.clientX, e.clientY)
        .map((x) => x.closest("[data-section-id]"))
        .find((x) => x);
      setHover(el?.getAttribute("data-section-id") ?? null);
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, [active]);

  useEffect(() => {
    if (!active) return;
    const list = sectionsRef.current;
    const parents = sectionParents(list);
    const chain = new Set<string>();
    for (let cur = hover; cur; cur = parents.get(cur) ?? null) chain.add(cur);
    // Le pointeur est sorti de ces sections : elles se replient.
    setOpen((prev) => {
      const kept = new Set([...prev].filter((id) => chain.has(id)));
      return kept.size === prev.size ? prev : kept;
    });
    const target = hover ? list.find((s) => s.id === hover) : undefined;
    if (!target?.collapsed || (skipId && chain.has(skipId))) return;
    const timer = setTimeout(() => setOpen((prev) => (prev.has(target.id) ? prev : new Set(prev).add(target.id))), DELAY_MS);
    return () => clearTimeout(timer);
  }, [hover, active, skipId]);

  return open;
}

// Lignes visées par les fils ouverts (.scratch/lisibilite-review/spec.md, « Lignes visées »), à part
// de l'affichage (DiffView.tsx).

import type { ReviewThread } from "../../api";
import { RANK, threadKind, type ThreadKind } from "./threadOrder";

/**
 * Marque de chaque ligne du nouveau fichier visée par un fil ouvert ; la plus importante l'emporte.
 * `lines` : lignes affichées ; `rangeOf` : plage d'un fil dans ces lignes, null s'il n'y est pas.
 */
export function lineMarks(threads: ReviewThread[], lines: number[], rangeOf: (th: ReviewThread) => [number, number] | null): Map<number, ThreadKind> {
  const marks = new Map<number, ThreadKind>();
  for (const th of threads) {
    const range = th.status === "open" ? rangeOf(th) : null;
    if (!range) continue;
    const kind = threadKind(th);
    for (const line of lines) {
      if (line < range[0] || line > range[1]) continue;
      const other = marks.get(line);
      if (!other || RANK[kind] < RANK[other]) marks.set(line, kind);
    }
  }
  return marks;
}

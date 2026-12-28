// Ordre des fils d'une review (.scratch/lisibilite-review/spec.md, « Liste des remarques »), à part
// de l'affichage (ThreadList.tsx).
//
// - sortThreads(fils, fichiers)     par gravité, puis dans l'ordre des fichiers et des lignes
// - stepThread(triés, courant, ±1)  fil ouvert suivant ou précédent

import type { ReviewThread } from "../../api";

/** Fils de l'utilisateur (sans gravité) avant les détails du reviewer. */
export const RANK = { blocking: 0, suggestion: 1, user: 2, nit: 3 } as const;
export type ThreadKind = keyof typeof RANK;
export const threadKind = (th: ReviewThread): ThreadKind => th.severity ?? "user";
const rank = (th: ReviewThread) => RANK[threadKind(th)];

/**
 * Tous les fils, quel que soit leur état. `files` : chemins dans l'ordre affiché. Comme à l'écran,
 * un fichier sorti du diff passe avant les autres, et un fil sur le fichier entier avant ses lignes.
 */
export function sortThreads(threads: ReviewThread[], files: string[]): ReviewThread[] {
  const gone = [...new Set(threads.map((th) => th.file))].filter((f) => !files.includes(f));
  const place = new Map([...gone, ...files].map((f, i) => [f, i]));
  const line = (th: ReviewThread, i: 0 | 1) => th.lines?.[i] ?? 0;
  return [...threads].sort(
    (a, b) => rank(a) - rank(b) || place.get(a.file)! - place.get(b.file)! || line(a, 0) - line(b, 0) || line(a, 1) - line(b, 1),
  );
}

/**
 * Fil ouvert suivant (1) ou précédent (-1) ; null : il n'y en a plus de ce côté. Sans fil courant,
 * on part du bout de la liste. `sorted` garde les fils fermés : un fil courant résolu entre-temps
 * tient encore sa place.
 */
export function stepThread(sorted: ReviewThread[], current: string | null, step: 1 | -1): string | null {
  const order = step === 1 ? sorted : [...sorted].reverse();
  const from = order.findIndex((th) => th.id === current);
  return order.slice(from + 1).find((th) => th.status === "open")?.id ?? null;
}

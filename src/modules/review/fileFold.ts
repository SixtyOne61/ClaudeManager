// Fichiers repliés ou dépliés dans la fenêtre de review (.scratch/lisibilite-review/spec.md, « Ordre,
// repli et "Lu" ») : la règle, à part de l'affichage (ReviewWindow.tsx). La raison du repli d'office
// vient du cœur (src-tauri/src/changes_triage.rs).

import type { ReviewThread, VcsFileDiff } from "../../api";

/** Fichiers dépliés (true) ou repliés (false) par l'utilisateur, par chemin. */
type FileFolds = ReadonlyMap<string, boolean>;

/** Réponses en cours de rédaction, par fil. */
type Typed = Pick<ReadonlyMap<string, string>, "get">;
type Thread = Pick<ReviewThread, "id" | "status">;

/**
 * Raison du repli d'office ; null : il n'y en a pas, ou un fil l'empêche. `threads` : fils du fichier.
 * Un fil ouvert l'empêche, et un fil devenu obsolète pendant qu'on y répond.
 */
export function autoFold(file: Pick<VcsFileDiff, "folded">, threads: Thread[], typed: Typed): VcsFileDiff["folded"] {
  return threads.some((th) => th.status === "open" || !!typed.get(th.id)?.trim()) ? null : file.folded;
}

/**
 * Déplié ? Le choix de l'utilisateur l'emporte sur la règle. `read` : fichier lu, replié même s'il
 * porte un fil ouvert.
 */
export function isFileOpen(file: Pick<VcsFileDiff, "path" | "folded">, threads: Thread[], folds: FileFolds, typed: Typed, read = false): boolean {
  return folds.get(file.path) ?? (!read && autoFold(file, threads, typed) === null);
}

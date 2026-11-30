// Lecture d'un diff unifié (`--- a/…`, `+++ b/…`, blocs `@@`) en lignes numérotées, pour la
// fenêtre de diff : affichage unifié ou côte à côte, et ancrage des fils de commentaire sur les
// lignes du nouveau fichier.

export type RowKind = "hunk" | "ctx" | "add" | "del";

export interface DiffRow {
  kind: RowKind;
  /** Numéro dans l'ancien fichier (null : ligne ajoutée, ou en-tête de bloc). */
  old: number | null;
  /** Numéro dans le nouveau fichier (null : ligne supprimée, ou en-tête de bloc). */
  new: number | null;
  text: string;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/;

/** Lignes d'un diff unifié, en-têtes de fichier ignorés. */
export function parseUnified(diff: string | undefined): DiffRow[] {
  if (!diff) return [];
  const rows: DiffRow[] = [];
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  const lines = diff.replace(/\r\n/g, "\n").split("\n");
  if (lines[lines.length - 1] === "") lines.pop(); // découpage après le dernier saut de ligne
  for (const line of lines) {
    const h = HUNK.exec(line);
    if (h) {
      oldNo = Number(h[1]);
      newNo = Number(h[2]);
      inHunk = true;
      rows.push({ kind: "hunk", old: null, new: null, text: line });
      continue;
    }
    if (!inHunk || line.startsWith("\\")) continue; // en-têtes `---` / `+++`, « \ No newline… »
    const text = line.slice(1);
    if (line[0] === "+") rows.push({ kind: "add", old: null, new: newNo++, text });
    else if (line[0] === "-") rows.push({ kind: "del", old: oldNo++, new: null, text });
    // Ligne de contexte (espace en tête, ou vide quand un outil a retiré l'espace).
    else rows.push({ kind: "ctx", old: oldNo++, new: newNo++, text });
  }
  return rows;
}

/** Une ligne de l'affichage côte à côte. */
export interface SplitRow {
  left: DiffRow | null;
  right: DiffRow | null;
  hunk?: DiffRow;
}

/** Côte à côte : chaque suite de suppressions est mise en face de la suite d'ajouts qui suit. */
export function toSplit(rows: DiffRow[]): SplitRow[] {
  const out: SplitRow[] = [];
  let i = 0;
  while (i < rows.length) {
    const r = rows[i];
    if (r.kind === "hunk") {
      out.push({ left: null, right: null, hunk: r });
      i++;
    } else if (r.kind === "ctx") {
      out.push({ left: r, right: r });
      i++;
    } else {
      const dels: DiffRow[] = [];
      const adds: DiffRow[] = [];
      while (i < rows.length && rows[i].kind === "del") dels.push(rows[i++]);
      while (i < rows.length && rows[i].kind === "add") adds.push(rows[i++]);
      for (let k = 0; k < Math.max(dels.length, adds.length); k++) out.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return out;
}

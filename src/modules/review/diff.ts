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
  /** Ligne modifiée appariée à une autre : morceaux de texte, ceux qui ont changé marqués. */
  segs?: Seg[];
}

/** Morceau d'une ligne modifiée ; `changed` : absent de l'autre version de la ligne. */
export interface Seg {
  text: string;
  changed: boolean;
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
  markWords(rows);
  return rows;
}

// ---- Surlignage des mots modifiés dans une ligne ------------------------------------------

const TOKEN = /\s+|\w+|[^\w\s]/g;
/** Au-delà, la comparaison coûterait trop cher : la ligne n'est pas surlignée. */
const MAX_TOKENS = 300;
/** Part minimale du texte en commun pour que le surlignage aide (sinon : ligne réécrite). */
const MIN_COMMON = 0.3;

/** Compare deux lignes mot à mot ; `null` si elles sont trop différentes (ou trop longues). */
export function diffWords(a: string, b: string): [Seg[], Seg[]] | null {
  const ta = a.match(TOKEN) ?? [];
  const tb = b.match(TOKEN) ?? [];
  if (!ta.length || !tb.length || ta.length > MAX_TOKENS || tb.length > MAX_TOKENS) return null;
  // Plus longue sous-suite commune.
  const n = ta.length;
  const m = tb.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = ta[i] === tb[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const keepA = new Array<boolean>(n).fill(false);
  const keepB = new Array<boolean>(m).fill(false);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (ta[i] === tb[j]) {
      keepA[i++] = keepB[j++] = true;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) i++;
    else j++;
  }
  const common = ta.reduce((len, t, k) => (keepA[k] ? len + t.length : len), 0);
  if (common < MIN_COMMON * Math.max(a.length, b.length)) return null;
  return [segments(ta, keepA), segments(tb, keepB)];
}

function segments(tokens: string[], keep: boolean[]): Seg[] {
  const out: Seg[] = [];
  tokens.forEach((t, k) => {
    const changed = !keep[k];
    const last = out[out.length - 1];
    if (last && last.changed === changed) last.text += t;
    else out.push({ text: t, changed });
  });
  return out;
}

/** Apparie, dans chaque suite de suppressions suivie d'ajouts, la k-ième suppression au k-ième ajout. */
function markWords(rows: DiffRow[]) {
  let i = 0;
  while (i < rows.length) {
    if (rows[i].kind !== "del") {
      i++;
      continue;
    }
    const dels: DiffRow[] = [];
    const adds: DiffRow[] = [];
    while (i < rows.length && rows[i].kind === "del") dels.push(rows[i++]);
    while (i < rows.length && rows[i].kind === "add") adds.push(rows[i++]);
    for (let k = 0; k < Math.min(dels.length, adds.length); k++) {
      const pair = diffWords(dels[k].text, adds[k].text);
      if (pair) [dels[k].segs, adds[k].segs] = pair;
    }
  }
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

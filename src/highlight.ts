// Coloration syntaxique des blocs de code (réponses de l'agent, différences de code).
//
// highlight.js (voir `hljs.ts`) est chargé paresseusement, au premier bloc à colorer : tant
// qu'il n'est pas là, les blocs s'affichent en texte brut, puis les composants abonnés
// (`useHighlighter`) se redessinent en couleur. La coloration ne produit que des
// `<span class="hljs-…">` autour du texte échappé : le texte du bloc (`textContent`), copié
// ou exécuté par `CodeRunner`, reste le texte brut. Langage inconnu ou absent : pas de
// coloration (pas de détection automatique, coûteuse et hasardeuse).

import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { HLJSApi } from "highlight.js";
import type { DiffLine } from "./conversation";
import type { DiffRow, Seg } from "./diff";
import { baseName } from "./format";

let engine: HLJSApi | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** Moteur chargé, ou `null` (pas encore chargé). */
export function getHighlighter(): HLJSApi | null {
  return engine;
}

/** Lance le chargement du moteur (une seule fois). Les abonnés sont prévenus à la fin. */
export function loadHighlighter(): Promise<void> {
  loading ??= import("./hljs").then(
    (m) => {
      engine = m.default;
      listeners.forEach((l) => l());
    },
    () => {
      // Échec (ne devrait pas arriver, le morceau est embarqué) : blocs non colorés.
    },
  );
  return loading;
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Moteur de coloration, ou `null` ; le composant se redessine quand il est chargé. */
export function useHighlighter(): HLJSApi | null {
  return useSyncExternalStore(subscribe, getHighlighter);
}

/** Texte brut → HTML coloré (celui de highlight.js, qui échappe le texte). */
type Highlight = (code: string) => string;

/**
 * Coloration d'un fichier d'après son extension, moteur chargé à la demande. `null` : langage
 * inconnu ou moteur pas encore chargé, à afficher en texte brut.
 */
export function useFileHighlight(path: string | null): Highlight | null {
  const lang = langFromPath(path);
  const hl = useHighlighter();
  useEffect(() => {
    if (lang) void loadHighlighter();
  }, [lang]);
  return useMemo(() => (hl && lang && hl.getLanguage(lang) ? (code) => hl.highlight(code, { language: lang, ignoreIllegals: true }).value : null), [hl, lang]);
}

/** Langage d'un bloc d'après sa chaîne d'information Markdown (« ts title=x » → « ts »). */
export function infoLang(info: string | undefined): string {
  return (info ?? "").trim().split(/\s+/)[0].toLowerCase();
}

/**
 * Classes gardées par le nettoyage du Markdown (toutes les autres sont retirées) :
 * `language-…` sur un `<code>` (bouton ▶), `hljs` / `hljs-…` produites par la coloration,
 * et le suffixe de sous-portée de highlight.js (`hljs-title function_`) seulement à côté
 * d'une classe `hljs-…`.
 */
export function keptClasses(nodeName: string, value: string): string {
  const tokens = value.split(/\s+/).filter(Boolean);
  const hasHljs = tokens.some((c) => /^hljs-[\w-]+$/.test(c));
  return tokens
    .filter(
      (c) =>
        c === "hljs" ||
        /^hljs-[\w-]+$/.test(c) ||
        (nodeName === "CODE" && /^language-[\w+-]+$/.test(c)) ||
        (hasHljs && /^[a-z]+_+$/.test(c)),
    )
    .join(" ");
}

/** Langage highlight.js d'un fichier, d'après son extension ; `null` si non pris en charge. */
export function langFromPath(path: string | null | undefined): string | null {
  if (!path) return null;
  const name = baseName(path).toLowerCase();
  if (name === "dockerfile" || name === "makefile") return null;
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  return EXT_LANG[name.slice(dot + 1)] ?? null;
}

const EXT_LANG: Record<string, string> = {
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  rs: "rust", py: "python", pyw: "python",
  c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", inl: "cpp",
  cs: "csharp", json: "json", jsonc: "json", yaml: "yaml", yml: "yaml", toml: "ini", ini: "ini",
  sh: "bash", bash: "bash", zsh: "bash", ps1: "powershell", psm1: "powershell", psd1: "powershell",
  sql: "sql", html: "xml", htm: "xml", xml: "xml", svg: "xml", vue: "xml",
  css: "css", md: "markdown", markdown: "markdown", diff: "diff", patch: "diff",
  go: "go", java: "java",
};

/**
 * Coupe le HTML produit par highlight.js en lignes : les `<span>` ouverts en fin de ligne
 * (commentaire ou chaîne sur plusieurs lignes) sont refermés puis rouverts à la ligne
 * suivante, pour que chaque ligne soit un fragment HTML complet.
 */
export function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let cur = "";
  const re = /<span class="[^"]*">|<\/span>|\n/g;
  let last = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    cur += html.slice(last, m.index);
    last = re.lastIndex;
    const tok = m[0];
    if (tok === "\n") {
      lines.push(cur + "</span>".repeat(open.length));
      cur = open.join("");
    } else if (tok === "</span>") {
      open.pop();
      cur += tok;
    } else {
      open.push(tok);
      cur += tok;
    }
  }
  lines.push(cur + html.slice(last));
  return lines;
}

/**
 * HTML coloré de chaque ligne d'une différence (`null` pour les séparations « ~ »).
 * Chaque modification (entre deux séparations) est colorée d'un seul tenant, côté ancien
 * (lignes « » et « - ») et côté nouveau (lignes « » et « + »), pour garder le contexte
 * des commentaires ou chaînes sur plusieurs lignes ; les lignes inchangées prennent la
 * coloration du côté nouveau.
 */
export function highlightDiff(lines: DiffLine[], highlight: Highlight): (string | null)[] {
  const out: (string | null)[] = lines.map(() => null);
  let start = 0;
  const flush = (end: number) => {
    const oldIdx: number[] = [];
    const newIdx: number[] = [];
    for (let i = start; i < end; i++) {
      if (lines[i].op !== "+") oldIdx.push(i);
      if (lines[i].op !== "-") newIdx.push(i);
    }
    const side = (idx: number[], keep: DiffLine["op"]) => {
      if (!idx.length) return;
      const html = splitHighlightedLines(highlight(idx.map((i) => lines[i].text).join("\n")));
      idx.forEach((i, k) => {
        if (lines[i].op === keep || (keep === "+" && lines[i].op === " ")) out[i] = html[k] ?? null;
      });
    };
    side(oldIdx, "-");
    side(newIdx, "+");
  };
  lines.forEach((l, i) => {
    if (l.op === "~") {
      flush(i);
      start = i + 1;
    }
  });
  flush(lines.length);
  return out;
}

/** Au-delà (caractères affichés), un diff reste en texte brut : le colorer figerait la fenêtre. */
export const MAX_COLORED_CHARS = 300_000;
/** De même si une ligne dépasse (code minifié, données) : le temps de highlight.js croît avec le
 *  carré de la longueur d'un mot. */
export const MAX_COLORED_LINE = 2_000;

const ROW_OP = { hunk: "~", ctx: " ", add: "+", del: "-" } as const;

/**
 * HTML coloré des lignes d'un diff unifié, mots modifiés entourés d'un `<mark>` ; chaque bloc `@@`
 * est coloré à part. `null` si le diff est trop gros ou a une ligne trop longue.
 */
export function highlightRows(rows: DiffRow[], highlight: Highlight): ReadonlyMap<DiffRow, string> | null {
  let chars = 0;
  for (const r of rows) {
    if (r.kind === "hunk") continue;
    chars += r.text.length;
    if (r.text.length > MAX_COLORED_LINE || chars > MAX_COLORED_CHARS) return null;
  }
  const html = highlightDiff(rows.map((r) => ({ op: ROW_OP[r.kind], text: r.text })), highlight);
  const out = new Map<DiffRow, string>();
  rows.forEach((r, i) => {
    const line = html[i];
    if (line !== null) out.set(r, r.segs ? markChanged(line, r.segs) : line);
  });
  return out;
}

/**
 * Pose les `<mark>` des morceaux modifiés dans le HTML coloré d'une ligne. Un morceau à cheval sur
 * plusieurs couleurs reçoit un `<mark>` par couleur, pour ne pas croiser les balises ; une entité
 * (`&lt;`) compte pour un caractère et n'est jamais coupée.
 */
function markChanged(html: string, segs: Seg[]): string {
  let out = "";
  let seg = 0;
  let left = segs[0]?.text.length ?? 0;
  let marking = false;
  const setMark = (on: boolean) => {
    if (on !== marking) out += on ? '<mark class="review-word">' : "</mark>";
    marking = on;
  };
  for (const [token] of html.matchAll(/<[^>]*>|&[^;]+;|[^<&]+/g)) {
    if (token[0] === "<") {
      setMark(false);
      out += token;
      continue;
    }
    const entity = token[0] === "&";
    for (let at = 0; at < token.length; ) {
      while (left === 0 && seg < segs.length - 1) left = segs[++seg].text.length;
      setMark(left > 0 && segs[seg].changed);
      const take = entity ? 1 : Math.min(left || Infinity, token.length - at);
      out += entity ? token : token.slice(at, at + take);
      at += entity ? token.length : take;
      left = Math.max(0, left - take);
    }
  }
  setMark(false);
  return out;
}

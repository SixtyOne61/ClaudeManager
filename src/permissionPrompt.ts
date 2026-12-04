// Demande de permission de Claude Code reprise dans la conversation (carte de permission,
// ADR 0008, voir PermissionCard) :
// - parsePermissionPrompt(lignes)   lit la boîte de permission sur l'écran du terminal (options
//                                   avec leur libellé exact, curseur, question) ;
// - permissionContent(demande)      ce qui est demandé, lu dans le `tool_input` du hook
//                                   `PermissionRequest` (commande, fichier, URL, JSON…) ;
// - stepPermissionWatch(…)          suivi de la boîte relue à intervalle régulier (apparition,
//                                   repli sur le terminal, réponse envoyée, réactivation).
//
// Formats relevés (Claude Code 2.x ; les anciennes versions encadrent la boîte de │) :
//
//   ────────────────────────────────────────────
//    Bash command
//
//      npm test
//      Run the test suite
//
//    Do you want to proceed?
//    ❯ 1. Yes
//      2. Yes, and don't ask again for npm test commands in C:\Projets\Site
//      3. No, and tell Claude what to do differently (esc)
//
// La lecture est tolérante (lignes vides, curseur ❯ ou >, libellé coupé sur deux lignes, pied
// « Esc to cancel ») ; si rien n'est reconnu, l'app retombe sur le terminal.

import type { ConfirmPrompt } from "./terminalPrompt";

/** Boîte de permission lue sur l'écran du terminal. */
export interface PermissionPrompt {
  /** Première ligne de la boîte (« Bash command »), vide si l'ouverture n'est pas à l'écran. */
  title: string;
  /** Lignes entre le titre et la question (commande, différence…), sans les bordures. */
  details: string[];
  /** Question au-dessus des options (« Do you want to proceed? »). */
  question: string;
  /** Libellés des options, sans leur numéro, tels que Claude Code les affiche. */
  options: string[];
  /** Option sous le curseur, à partir de 0. */
  selected: number;
}

/** Résumé de la demande gardé par le hook `PermissionRequest` (voir activity.rs). */
export interface PermissionRequest {
  toolName: string;
  toolInput?: unknown;
  toolUseId?: string | null;
  /** Un texte de `toolInput` a été raccourci. */
  truncated?: boolean;
}

/** Option : « ❯ 1. Yes », « > 2. No », « 3) No ». */
const OPTION = /^(\s*)([❯›>]\s*)?(\d)[.)]\s+(\S.*?)\s*$/;
/** Ouverture de boîte : trait plein, avec ou sans coins. */
const TOP = /^\s*[╭┌]?[─━]{8,}[╮┐]?\s*$/;
/** Fermeture d'un cadre. */
const BOTTOM = /^\s*[╰└][─━]+[╯┘]?\s*$/;
/** Lignes non vides permises sous les options (pied : « Esc to cancel · Tab to amend »). */
const MAX_FOOTER = 4;
/** Lignes remontées au plus pour trouver l'ouverture de la boîte. */
const MAX_HEADER = 60;

/** Ligne sans les bordures verticales d'un cadre ni les espaces de fin. */
function unframe(line: string): string {
  let s = line.replace(/\s+$/, "");
  const m = /^(\s*)│(.*?)(│)?$/.exec(s);
  if (m) s = m[2].replace(/\s+$/, "");
  return s;
}

interface FoundOption {
  num: number;
  label: string;
  cursor: boolean;
  /** Colonne où commence le libellé (lignes de suite au moins aussi indentées). */
  col: number;
}

function option(line: string): FoundOption | null {
  const m = OPTION.exec(line);
  if (!m) return null;
  const col = line.indexOf(m[4], m[1].length + (m[2]?.length ?? 0) + 2);
  return { num: Number(m[3]), label: m[4], cursor: !!m[2], col };
}

const indentOf = (s: string) => s.length - s.trimStart().length;

/** Lit la boîte de permission dans les lignes visibles du terminal (null : aucune reconnue). */
export function parsePermissionPrompt(screen: string[]): PermissionPrompt | null {
  const lines = screen.map(unframe);
  // Dernière option à l'écran.
  let last = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (option(lines[i])) {
      last = i;
      break;
    }
  }
  if (last < 0) return null;
  const found: FoundOption[] = [option(lines[last])!];
  // Sous la dernière option : suite de son libellé (collée et indentée), puis le pied.
  let j = last + 1;
  for (; j < lines.length && lines[j].trim() && !BOTTOM.test(lines[j]) && indentOf(lines[j]) >= found[0].col; j++) found[0].label += " " + lines[j].trim();
  const footer = lines.slice(j).filter((l) => l.trim() && !BOTTOM.test(l) && !TOP.test(l));
  if (footer.length > MAX_FOOTER) return null;
  // Au-dessus : les autres options, lignes vides admises, libellés sur plusieurs lignes.
  /** Ligne de la première option retenue. */
  let first = last;
  let pending: string[] = [];
  for (let i = last - 1; i >= 0; i--) {
    const l = lines[i];
    if (!l.trim()) continue;
    const o = option(l);
    if (!o) {
      pending.unshift(l);
      continue;
    }
    if (o.num !== found[0].num - 1 || pending.some((p) => indentOf(p) < o.col)) break;
    if (pending.length) o.label += " " + pending.map((p) => p.trim()).join(" ");
    pending = [];
    found.unshift(o);
    first = i;
  }
  if (found[0].num !== 1 || found.length < 2) return null;
  const options = found.map((o) => o.label);
  if (!options.some((o) => /^(yes|no)\b/i.test(o))) return null;
  // Question : première ligne non vide au-dessus des options.
  let q = first - 1;
  while (q >= 0 && !lines[q].trim()) q--;
  if (q < 0 || TOP.test(lines[q])) return null;
  const question = lines[q].trim();
  // Titre et contenu : jusqu'à l'ouverture de la boîte (les cadres intérieurs sont sautés).
  const body: string[] = [];
  let depth = 0;
  let opened = false;
  for (let k = q - 1; k >= 0 && k >= q - MAX_HEADER; k--) {
    const l = lines[k];
    if (BOTTOM.test(l)) {
      depth++;
      continue;
    }
    if (TOP.test(l)) {
      if (depth > 0 && /[╭┌]/.test(l)) {
        depth--;
        continue;
      }
      opened = true;
      break;
    }
    body.unshift(l);
  }
  const text = opened ? body.filter((l) => l.trim()) : [];
  const minIndent = Math.min(...text.map(indentOf));
  const shown = text.map((l) => l.slice(minIndent));
  const selected = Math.max(0, found.findIndex((o) => o.cursor));
  return { title: shown[0]?.trim() ?? "", details: shown.slice(1), question, options, selected };
}

/** Option qui refuse (« No », « No, and tell Claude what to do differently (esc) »). */
export function isNegativeOption(label: string): boolean {
  return /^no\b/i.test(label.trim());
}

/** Même boîte (titre, question et options), où que soit le curseur. */
export function sameBox(a: PermissionPrompt | null, b: PermissionPrompt | null): boolean {
  if (!a || !b) return a === b;
  return a.title === b.title && a.question === b.question && JSON.stringify(a.options) === JSON.stringify(b.options);
}

/** Même lecture de l'écran, curseur compris. */
export function samePermissionPrompt(a: PermissionPrompt | null, b: PermissionPrompt | null): boolean {
  return sameBox(a, b) && a?.selected === b?.selected;
}

/** Forme attendue par `answerKeys` (src/terminalPrompt.ts). */
export function asConfirm(p: PermissionPrompt): ConfirmPrompt {
  return { title: p.title, details: p.details, options: p.options, selected: p.selected };
}

// ---- Contenu de la demande -------------------------------------------------------------

/** Ce qui est demandé, lu dans `tool_input`. */
export type PermissionContent =
  | { kind: "command"; command: string; description: string | null }
  | { kind: "file"; path: string; edit: boolean }
  | { kind: "web"; url: string; prompt: string | null }
  | { kind: "search"; query: string }
  | { kind: "text"; text: string }
  | { kind: "json"; json: string };

const str = (o: Record<string, unknown>, k: string): string | null => (typeof o[k] === "string" && o[k] ? (o[k] as string) : null);

export function permissionContent(req: PermissionRequest): PermissionContent | null {
  const input = req.toolInput && typeof req.toolInput === "object" && !Array.isArray(req.toolInput) ? (req.toolInput as Record<string, unknown>) : null;
  if (!input) return null;
  switch (req.toolName) {
    case "Bash":
    case "PowerShell": {
      const command = str(input, "command");
      return command ? { kind: "command", command, description: str(input, "description") } : null;
    }
    case "Edit":
    case "MultiEdit":
    case "Write":
    case "NotebookEdit": {
      const path = str(input, "file_path") ?? str(input, "notebook_path");
      return path ? { kind: "file", path, edit: req.toolName !== "Write" } : null;
    }
    case "WebFetch": {
      const url = str(input, "url");
      return url ? { kind: "web", url, prompt: str(input, "prompt") } : null;
    }
    case "WebSearch": {
      const query = str(input, "query");
      return query ? { kind: "search", query } : null;
    }
    case "ExitPlanMode": {
      const plan = str(input, "plan");
      return plan ? { kind: "text", text: plan } : null;
    }
  }
  // Outils MCP et autres : paramètres en JSON lisible.
  if (Object.keys(input).length === 0) return null;
  return { kind: "json", json: JSON.stringify(input, null, 2) };
}

/** Outils dont la carte montre une différence de code (calculée par le backend). */
export function hasDiff(req: PermissionRequest | null | undefined): boolean {
  return !!req && ["Edit", "MultiEdit", "Write"].includes(req.toolName) && !!req.toolInput && typeof req.toolInput === "object";
}

// ---- Suivi de la boîte à l'écran -------------------------------------------------------

/** Délai pour reconnaître la boîte après le passage à « action requise » ; au-delà, repli. */
export const PERMISSION_APPEAR_MS = 1500;
/** Après une réponse, la boîte encore là au bout de ce délai : la carte se réactive. */
export const PERMISSION_RETRY_MS = 3000;
/** Lectures sans boîte d'affilée avant de la considérer fermée (l'écran se redessine). */
const MISSES_TO_CLOSE = 3;

/**
 * Où en est la carte :
 * - `reading`   la boîte n'est pas encore reconnue (carte d'attente, la zone de saisie est cachée) ;
 * - `shown`     carte active ;
 * - `answered`  touches envoyées, en attente du hook suivant (`negative` : la zone de saisie
 *               revient tout de suite pour écrire la consigne) ;
 * - `fallback`  boîte non reconnue : le terminal remonte ;
 * - `closed`    la boîte a disparu (réponse donnée dans le terminal).
 */
export type PermissionWatch =
  | { phase: "reading"; since: number }
  | { phase: "shown"; prompt: PermissionPrompt; misses: number }
  | { phase: "answered"; prompt: PermissionPrompt; at: number; negative: boolean; misses: number }
  | { phase: "fallback" }
  | { phase: "closed" };

/** Nouvelle lecture de l'écran (`prompt` : boîte reconnue ou null). Renvoie le même objet si rien ne change. */
export function stepPermissionWatch(w: PermissionWatch, prompt: PermissionPrompt | null, now: number): PermissionWatch {
  switch (w.phase) {
    case "reading":
      if (prompt) return { phase: "shown", prompt, misses: 0 };
      return now - w.since > PERMISSION_APPEAR_MS ? { phase: "fallback" } : w;
    case "fallback":
    case "closed":
      return prompt ? { phase: "shown", prompt, misses: 0 } : w;
    case "shown":
      if (prompt) return samePermissionPrompt(prompt, w.prompt) && w.misses === 0 ? w : { phase: "shown", prompt, misses: 0 };
      return w.misses + 1 >= MISSES_TO_CLOSE ? { phase: "closed" } : { ...w, misses: w.misses + 1 };
    case "answered":
      if (!prompt) return w.misses + 1 >= MISSES_TO_CLOSE ? { phase: "closed" } : { ...w, misses: w.misses + 1 };
      // Une autre boîte : nouvelle demande.
      if (!sameBox(prompt, w.prompt)) return { phase: "shown", prompt, misses: 0 };
      // Toujours la même boîte après le délai : la réponse n'a pas pris, la carte se réactive.
      if (now - w.at > PERMISSION_RETRY_MS) return { phase: "shown", prompt, misses: 0 };
      return w.misses === 0 ? w : { ...w, misses: 0 };
  }
}

/** La carte prend la place de la zone de saisie (sinon : terminal ou zone de saisie). */
export function permissionCardVisible(w: PermissionWatch | null): boolean {
  if (!w) return false;
  return w.phase === "reading" || w.phase === "shown" || (w.phase === "answered" && !w.negative);
}

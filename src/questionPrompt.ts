// Questions `AskUserQuestion` de Claude Code reprises dans la conversation (carte de questions,
// ticket 13, même voie que la carte de permission, ADR 0008, voir QuestionCard) :
// - askQuestions(demande)          les questions et leurs options, lues dans le `tool_input`
//                                  que le hook `PermissionRequest` transmet ;
// - parseQuestionScreen(lignes, q) lit l'écran du terminal : question affichée (onglet), options
//                                  avec cases et curseur, ligne « Autre réponse », « Next »,
//                                  ou l'écran final de validation ;
// - planStep(…)                    prochaine touche à envoyer et ce que l'écran doit montrer ensuite ;
// - driveQuestionAnswers(…)        envoie les réponses étape par étape, en relisant l'écran après
//                                  chaque envoi ; au moindre écart, échec (repli sur le terminal).
//
// Format attendu (Claude Code 2.x, reconstitué, à tolérer) :
//
//   ────────────────────────────────────────────
//    ←  ☐ Cadre  ☐ Tests  ✔ Submit  →
//
//   Quel cadre utiliser pour l'interface ?
//
//   ❯ 1. React
//        Bibliothèque de composants
//     2. Vue
//     3. Type something.
//
//   Enter to select · Tab/Arrow keys to navigate · Esc to cancel
//
// Choix multiple : « 1. [ ] Vitest » / « 2. [✔] Playwright », puis une ligne « Next » ou
// « Submit ». Écran final : « Review your answers », le rappel des réponses (« ● question »
// « → réponse »), puis « ❯ 1. Submit answers  2. Cancel » (avant 2.1.3xx, une ligne « Ready to
// submit your answers? » précédait les boutons). La ligne « Autre réponse » devient un champ de texte quand
// le curseur est dessus : on y tape la réponse.

import type { PermissionRequest } from "./permissionPrompt";

// ---- Questions transmises par le hook ----------------------------------------------------

export interface AskOption {
  label: string;
  description: string;
}

export interface AskQuestion {
  question: string;
  /** Étiquette courte (« Cadre »), affichée en pastille. */
  header: string;
  options: AskOption[];
  multiSelect: boolean;
}

/** Réponse à une question : options choisies (index) et texte libre (« Autre réponse »). */
export interface QuestionAnswer {
  choices: number[];
  other: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** Questions d'une demande `AskUserQuestion` (null : autre outil ou paramètres illisibles). */
export function askQuestions(req: PermissionRequest | null | undefined): AskQuestion[] | null {
  if (!req || req.toolName !== "AskUserQuestion" || !isObj(req.toolInput)) return null;
  const qs = req.toolInput.questions;
  if (!Array.isArray(qs) || qs.length === 0) return null;
  const out: AskQuestion[] = [];
  for (const q of qs) {
    if (!isObj(q) || typeof q.question !== "string" || !q.question.trim() || !Array.isArray(q.options) || q.options.length === 0) return null;
    const options: AskOption[] = [];
    for (const o of q.options) {
      if (!isObj(o) || typeof o.label !== "string" || !o.label.trim()) return null;
      options.push({ label: o.label, description: typeof o.description === "string" ? o.description : "" });
    }
    out.push({ question: q.question, header: typeof q.header === "string" ? q.header : "", options, multiSelect: q.multiSelect === true });
  }
  return out;
}

/** La question a une réponse (au moins une option, ou un texte libre). */
export function isQuestionAnswered(a: QuestionAnswer | undefined): boolean {
  return !!a && (a.choices.length > 0 || a.other.trim().length > 0);
}

/** Clic sur une option : choix unique (remplace, efface le texte libre) ou multiple (bascule). */
export function toggleChoice(q: AskQuestion, a: QuestionAnswer, index: number): QuestionAnswer {
  if (!q.multiSelect) return { choices: [index], other: "" };
  const choices = a.choices.includes(index) ? a.choices.filter((c) => c !== index) : [...a.choices, index].sort((x, y) => x - y);
  return { ...a, choices };
}

/** Texte libre : en choix unique, il remplace l'option choisie. */
export function setOtherText(q: AskQuestion, a: QuestionAnswer, text: string): QuestionAnswer {
  return q.multiSelect ? { ...a, other: text } : { choices: text.trim() ? [] : a.choices, other: text };
}

// ---- Lecture de l'écran ------------------------------------------------------------------

/** Ligne numérotée de l'écran. */
export interface ScreenRow {
  num: number;
  /** Libellé sans numéro ni case. */
  label: string;
  /** Case cochée, décochée, ou null sans case. */
  checked: boolean | null;
  cursor: boolean;
}

export type QuestionScreen =
  | {
      kind: "question";
      /** Question affichée (index dans les questions de la demande). */
      index: number;
      rows: ScreenRow[];
      /** Ligne sous le curseur (-1 : pas de curseur visible). */
      selected: number;
      /** Ligne de chaque option de la question, dans l'ordre. */
      optionRows: number[];
      /** Ligne « Autre réponse » (« Type something. »), null si absente. */
      otherRow: number | null;
      /** Ligne qui valide la question (« Next », « Submit »), null si absente. */
      nextRow: number | null;
    }
  | {
      kind: "review";
      rows: ScreenRow[];
      selected: number;
      /** Ligne « Submit answers ». */
      submitRow: number;
    };

/** Ligne numérotée : « ❯ 1. React », « 2. [✔] Vue », « > 3) Autre ». */
const ROW = /^(\s*)([❯›>]\s*)?(\d{1,2})[.)](?:\s+(.*?))?\s*$/;
/** Case en tête de libellé : « [ ] », « [x] », « [✔] », « ☐ », « ☒ »… */
const BOX = /^(?:\[([^\]]?)\]|([☐☑☒◻◼□■]))\s*(.*)$/;
const CHECKED_SYMBOL = /[☑☒◼■]/;
/** Trait d'ouverture de la boîte. */
const RULE = /^\s*[╭┌]?[─━]{8,}[╮┐]?\s*$/;
/** Barre d'onglets : « ←  ☐ Cadre  ✔ Submit  → ». */
const TABS = /[←→]|[☐☒☑✔]\s*\S.*[☐☒☑✔]/;
/** Ligne qui valide une question à choix multiple. */
const NEXT = /^(next|submit|continue|done|suivant|valider|envoyer)\b/i;
/** Ligne « Chat about this » (ignorée). */
const CHAT = /chat about this|discuter/i;
/** Écran final de validation. */
const REVIEW = /submit|review|envoyer|valider/i;
const SUBMIT = /^(submit|envoyer|valider)/i;
/** Titre de l'écran final (Claude Code 2.1.3xx n'affiche plus « Ready to submit your answers? »). */
const REVIEW_TITLE = /review your answers|vérifie[rz]? (vos|tes) réponses/i;
/** Lignes non numérotées permises entre deux options (descriptions sur plusieurs lignes). */
const MAX_BETWEEN = 8;
/** Lignes non vides permises sous la dernière option (pied). */
const MAX_FOOTER = 4;
/** Lignes au plus pour le texte de la question. */
const MAX_QUESTION_LINES = 6;

function unframe(line: string): string {
  let s = line.replace(/\s+$/, "");
  const m = /^(\s*)│(.*?)(│)?$/.exec(s);
  if (m) s = m[2].replace(/\s+$/, "");
  return s;
}

/** Texte comparable : blancs réduits, casse ignorée. */
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

function row(line: string): (ScreenRow & { col: number }) | null {
  const m = ROW.exec(line);
  if (!m) return null;
  let label = m[4] ?? "";
  let checked: boolean | null = null;
  const b = BOX.exec(label);
  if (b) {
    checked = b[2] ? CHECKED_SYMBOL.test(b[2]) : !!b[1] && b[1] !== " ";
    label = b[3];
  }
  const col = m[1].length + (m[2]?.length ?? 0) + m[3].length + 2;
  return { num: Number(m[3]), label, checked, cursor: !!m[2], col };
}

/** Le libellé affiché correspond à celui de la demande (libellé coupé ou complété tolérés). */
function sameLabel(shown: string, wanted: string): boolean {
  const a = norm(shown);
  const b = norm(wanted);
  if (!a || !b) return false;
  return a === b || (a.length >= 6 && b.startsWith(a)) || a.startsWith(b);
}

/** Le texte de la question à l'écran correspond à celui de la demande (coupé toléré). */
function sameQuestion(shown: string, wanted: string): boolean {
  const a = norm(shown);
  const b = norm(wanted);
  return a === b || (a.length >= 10 && (b.startsWith(a) || a.startsWith(b)));
}

/** Lit l'écran des questions dans les lignes visibles du terminal (null : rien de reconnu). */
export function parseQuestionScreen(screen: string[], questions: AskQuestion[]): QuestionScreen | null {
  const lines = screen.map(unframe);
  let last = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (row(lines[i])) {
      last = i;
      break;
    }
  }
  if (last < 0) return null;
  const lastRow = row(lines[last])!;
  // Sous la dernière ligne : sa description (indentée), puis le pied.
  let j = last + 1;
  for (; j < lines.length && lines[j].trim() && !RULE.test(lines[j]) && lines[j].length - lines[j].trimStart().length >= lastRow.col; j++);
  const footer = lines.slice(j).filter((l) => l.trim() && !RULE.test(l));
  if (footer.length > MAX_FOOTER) return null;
  // Au-dessus : les autres lignes numérotées, descriptions et séparateurs admis entre elles.
  const found = [lastRow];
  let first = last;
  let between = 0;
  for (let i = last - 1; i >= 0 && found[0].num > 1; i--) {
    const l = lines[i];
    const r = row(l);
    if (!r) {
      if (l.trim() && !RULE.test(l) && ++between > MAX_BETWEEN) return null;
      continue;
    }
    if (r.num !== found[0].num - 1) return null;
    found.unshift(r);
    first = i;
    between = 0;
  }
  if (found[0].num !== 1 || found.length < 2) return null;
  // Texte au-dessus de la première option : la question (ou « Ready to submit your answers? »).
  let q = first - 1;
  while (q >= 0 && !lines[q].trim()) q--;
  const text: string[] = [];
  for (; q >= 0 && lines[q].trim() && !RULE.test(lines[q]) && !TABS.test(lines[q]) && text.length < MAX_QUESTION_LINES; q--) text.unshift(lines[q].trim());
  const rows: ScreenRow[] = found.map(({ num, label, checked, cursor }) => ({ num, label, checked, cursor }));
  const selected = rows.findIndex((r) => r.cursor);
  // Écran final de validation : « Submit answers » sous « Review your answers » (ou une phrase
  // « Ready to submit your answers? » juste au-dessus, dans les versions plus anciennes).
  const submitRow = rows.findIndex((r) => SUBMIT.test(r.label));
  const reviewShown = submitRow >= 0 && (REVIEW.test(text.join(" ")) || lines.slice(0, first).some((l) => REVIEW_TITLE.test(l)));
  if (text.length === 0) return reviewShown ? { kind: "review", rows, selected, submitRow } : null;
  const shown = text.join(" ");

  // Une question de la demande, dont toutes les options sont là, dans l'ordre.
  for (let index = 0; index < questions.length; index++) {
    const qu = questions[index];
    // Question coupée sur plusieurs lignes : on compare aussi la dernière ligne seule.
    if (!sameQuestion(shown, qu.question) && !sameQuestion(text[text.length - 1], qu.question)) continue;
    if (rows.length < qu.options.length) continue;
    if (!qu.options.every((o, k) => sameLabel(rows[k].label, o.label))) continue;
    let otherRow: number | null = null;
    let nextRow: number | null = null;
    for (let k = qu.options.length; k < rows.length; k++) {
      const label = rows[k].label;
      if (NEXT.test(label)) nextRow ??= k;
      else if (CHAT.test(label)) continue;
      else if (otherRow === null && nextRow === null && k === qu.options.length) otherRow = k;
    }
    return { kind: "question", index, rows, selected, optionRows: qu.options.map((_, k) => k), otherRow, nextRow };
  }
  return reviewShown ? { kind: "review", rows, selected, submitRow } : null;
}

// ---- Suite de touches ----------------------------------------------------------------------

const UP = "\x1b[A";
const DOWN = "\x1b[B";
export const ENTER = "\r";
export const SPACE = " ";
export const TAB = "\t";

/** Ce que l'écran doit montrer après l'envoi (`index` -1 : écran de validation). */
export type Expect =
  | { type: "cursor"; index: number; row: number }
  | { type: "checked"; index: number; row: number; checked: boolean }
  | { type: "text"; index: number; row: number; text: string }
  | { type: "leave"; index: number };

export type Step =
  | {
      keys: string;
      expect: Expect;
      /** Touches à essayer si l'écran ne montre pas l'effet attendu (case : Espace puis Entrée). */
      alt?: string;
      /** La question `commit` est validée quand l'écran la quitte. */
      commit?: number;
      /** Dernière étape : les réponses sont envoyées. */
      final?: boolean;
    }
  | { done: true }
  | { fail: string };

/** Texte libre tel qu'il est tapé : une seule ligne, sans caractères de contrôle. */
export function typedText(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\r\n\t]+/g, " ").replace(/[\x00-\x1f\x7f]/g, "").trim();
}

/** La ligne « Autre réponse » montre le texte tapé (son début, la ligne peut être coupée). */
function showsText(label: string, text: string): boolean {
  const want = norm(text).slice(0, 16);
  return want.length > 0 && norm(label).includes(want);
}

function move(from: number, to: number): string {
  const d = to - from;
  return d > 0 ? DOWN.repeat(d) : UP.repeat(-d);
}

/**
 * Prochaine étape d'après l'écran lu. `committed[i]` : la question i est déjà validée
 * (l'écran l'a quittée après notre Entrée).
 */
export function planStep(screen: QuestionScreen, questions: AskQuestion[], answers: QuestionAnswer[], committed: boolean[]): Step {
  const cursorTo = (index: number, row: number): Step =>
    screen.selected < 0 ? { fail: "curseur introuvable" } : { keys: move(screen.selected, row), expect: { type: "cursor", index, row } };

  if (screen.kind === "review") {
    if (!committed.every(Boolean)) return { fail: "validation avant la fin des réponses" };
    if (screen.selected !== screen.submitRow) return cursorTo(-1, screen.submitRow);
    return { keys: ENTER, expect: { type: "leave", index: -1 }, final: true };
  }

  const qi = screen.index;
  // Question déjà validée encore à l'écran : la réponse n'a pas pris.
  if (committed[qi]) return { fail: `question ${qi + 1} toujours affichée` };
  const q = questions[qi];
  const a = answers[qi];
  if (!q || !isQuestionAnswered(a)) return { fail: `question ${qi + 1} sans réponse` };
  const other = typedText(a.other);

  if (!q.multiSelect) {
    if (other) {
      if (screen.otherRow === null) return { fail: "pas de ligne « Autre réponse »" };
      if (screen.selected !== screen.otherRow) return cursorTo(qi, screen.otherRow);
      if (!showsText(screen.rows[screen.otherRow].label, other)) return { keys: other, expect: { type: "text", index: qi, row: screen.otherRow, text: other } };
      return { keys: ENTER, expect: { type: "leave", index: qi }, commit: qi };
    }
    const target = screen.optionRows[a.choices[0]];
    if (target === undefined) return { fail: "option introuvable" };
    if (screen.selected !== target) return cursorTo(qi, target);
    return { keys: ENTER, expect: { type: "leave", index: qi }, commit: qi };
  }

  // Choix multiple : cocher / décocher chaque option, une à une.
  for (let k = 0; k < q.options.length; k++) {
    const r = screen.optionRows[k];
    const checked = screen.rows[r].checked;
    if (checked === null) return { fail: "cases illisibles" };
    const want = a.choices.includes(k);
    if (checked === want) continue;
    if (screen.selected !== r) return cursorTo(qi, r);
    return { keys: SPACE, alt: ENTER, expect: { type: "checked", index: qi, row: r, checked: want } };
  }
  if (other) {
    if (screen.otherRow === null) return { fail: "pas de ligne « Autre réponse »" };
    const r = screen.otherRow;
    if (!showsText(screen.rows[r].label, other)) {
      if (screen.selected !== r) return cursorTo(qi, r);
      return { keys: other, expect: { type: "text", index: qi, row: r, text: other } };
    }
    if (screen.rows[r].checked === false) {
      if (screen.selected !== r) return cursorTo(qi, r);
      return { keys: ENTER, expect: { type: "checked", index: qi, row: r, checked: true } };
    }
  }
  if (screen.nextRow === null) return { keys: TAB, expect: { type: "leave", index: qi }, commit: qi };
  if (screen.selected !== screen.nextRow) return cursorTo(qi, screen.nextRow);
  return { keys: ENTER, expect: { type: "leave", index: qi }, commit: qi };
}

const shownIndex = (s: QuestionScreen) => (s.kind === "review" ? -1 : s.index);

/** L'écran montre l'effet attendu (`null` : rien de reconnu à l'écran). */
export function expectMet(e: Expect, s: QuestionScreen | null): boolean {
  if (e.type === "leave") return !!s && shownIndex(s) !== e.index;
  if (!s || shownIndex(s) !== e.index) return false;
  switch (e.type) {
    case "cursor":
      return s.selected === e.row;
    case "checked":
      return s.rows[e.row]?.checked === e.checked;
    case "text":
      return showsText(s.rows[e.row]?.label ?? "", e.text);
  }
}

// ---- Envoi des réponses --------------------------------------------------------------------

export interface DriveIO {
  /** Lit l'écran (null : rien de reconnu). */
  read(): QuestionScreen | null;
  write(keys: string): Promise<void> | void;
  sleep(ms: number): Promise<void>;
  /** Le suivi est abandonné (état changé, carte fermée). */
  cancelled?(): boolean;
}

export type DriveResult = { ok: true } | { ok: false; reason: string };

/** Délai pour voir l'effet d'une touche à l'écran. */
export const QUESTION_STEP_MS = 1500;
const POLL_MS = 60;
/** Lectures vides d'affilée qui valent « l'écran des questions est fermé ». */
const EMPTY_READS_CLOSED = 4;
const MAX_STEPS = 80;
/** Déplacements du curseur sans le résultat attendu, au plus. */
const MAX_CURSOR_MISSES = 3;

/**
 * Envoie les réponses comme au clavier, en relisant l'écran après chaque touche. Échec au
 * moindre écart (l'appelant fait alors remonter le terminal).
 */
export async function driveQuestionAnswers(
  io: DriveIO,
  questions: AskQuestion[],
  answers: QuestionAnswer[],
  opts: { stepMs?: number; pollMs?: number } = {},
): Promise<DriveResult> {
  const stepMs = opts.stepMs ?? QUESTION_STEP_MS;
  const pollMs = opts.pollMs ?? POLL_MS;
  const committed = questions.map(() => false);
  const cancelled = () => io.cancelled?.() ?? false;

  /** Attend que l'écran montre l'effet ; `closed` : l'écran des questions a disparu. */
  const waitFor = async (e: Expect | null): Promise<"met" | "closed" | "timeout"> => {
    const until = Date.now() + stepMs;
    let empty = 0;
    for (;;) {
      if (cancelled()) return "timeout";
      const s = io.read();
      if (e && expectMet(e, s)) return "met";
      empty = s ? 0 : empty + 1;
      if (empty >= EMPTY_READS_CLOSED && (!e || e.type === "leave")) return "closed";
      if (Date.now() > until) return "timeout";
      await io.sleep(pollMs);
    }
  };

  let cursorMisses = 0;
  for (let n = 0; n < MAX_STEPS; n++) {
    if (cancelled()) return { ok: false, reason: "abandon" };
    let screen = io.read();
    if (!screen) {
      // Écran en train de se redessiner, ou questions fermées.
      const until = Date.now() + stepMs;
      while (!screen && Date.now() <= until && !cancelled()) {
        await io.sleep(pollMs);
        screen = io.read();
      }
      // Plusieurs questions : l'écran de validation doit suivre ; s'il reste illisible,
      // « Submit answers » n'est pas parti, le terminal remonte plutôt qu'une attente muette.
      if (!screen)
        return committed.every(Boolean) && questions.length === 1
          ? { ok: true }
          : { ok: false, reason: committed.every(Boolean) ? "écran de validation introuvable" : "écran des questions introuvable" };
    }
    const step = planStep(screen, questions, answers, committed);
    if ("done" in step) return { ok: true };
    if ("fail" in step) return { ok: false, reason: step.fail };
    await io.write(step.keys);
    let r = await waitFor(step.expect);
    if (r === "timeout" && step.alt) {
      await io.write(step.alt);
      r = await waitFor(step.expect);
    }
    if (r === "timeout") {
      if (step.expect.type === "cursor" && ++cursorMisses < MAX_CURSOR_MISSES) continue;
      return { ok: false, reason: `étape non vérifiée (${step.expect.type})` };
    }
    if (step.commit !== undefined) committed[step.commit] = true;
    // Plusieurs questions : l'écran de validation suit toujours la dernière. Un écran vide
    // juste après n'est qu'un redessin (Claude Code peut mettre plus de quelques lectures à
    // l'afficher) : on continue pour valider, sinon « Submit answers » reste en attente.
    if (step.final || (r === "closed" && committed.every(Boolean) && questions.length === 1)) return { ok: true };
  }
  return { ok: false, reason: "trop d'étapes" };
}

// ---- Suivi de l'écran avant l'envoi --------------------------------------------------------

/** Délai pour reconnaître l'écran des questions ; au-delà, repli sur le terminal. */
export const QUESTION_APPEAR_MS = 1500;
/** Après l'envoi, l'écran des questions encore là au bout de ce délai : la carte se réactive. */
export const QUESTION_RETRY_MS = 3000;

/**
 * Où en est la carte :
 * - `reading`   écran pas encore reconnu (carte d'attente) ;
 * - `shown`     carte active (`other` : Claude Code propose « Autre réponse ») ;
 * - `sending`   réponses en cours d'envoi ;
 * - `sent`      réponses envoyées, en attente du hook suivant (`declined` : Échap, la zone de
 *               saisie revient pour écrire la suite) ;
 * - `fallback`  écran non reconnu, ou écart pendant l'envoi : le terminal remonte.
 */
export type QuestionWatch =
  | { phase: "reading"; since: number }
  | { phase: "shown"; other: boolean }
  | { phase: "sending"; other: boolean }
  | { phase: "sent"; other: boolean; at: number; declined?: boolean }
  | { phase: "fallback" };

/** Nouvelle lecture de l'écran (hors envoi). Renvoie le même objet si rien ne change. */
export function stepQuestionWatch(w: QuestionWatch, screen: QuestionScreen | null, now: number): QuestionWatch {
  switch (w.phase) {
    case "reading":
      if (screen?.kind === "question") return { phase: "shown", other: screen.otherRow !== null };
      return now - w.since > QUESTION_APPEAR_MS ? { phase: "fallback" } : w;
    case "sent":
      // Toujours une question à l'écran après le délai : la carte se réactive.
      if (screen?.kind === "question" && now - w.at > QUESTION_RETRY_MS) return { phase: "shown", other: w.other };
      // Écran de validation toujours là : « Submit answers » n'est pas parti, le terminal remonte.
      if (screen?.kind === "review" && !w.declined && now - w.at > QUESTION_RETRY_MS) return { phase: "fallback" };
      return w;
    default:
      return w;
  }
}

/** La carte prend la place de la zone de saisie. */
export function questionCardVisible(w: QuestionWatch | null): boolean {
  return !!w && w.phase !== "fallback" && !(w.phase === "sent" && w.declined);
}

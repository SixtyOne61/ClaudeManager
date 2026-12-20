import { describe, expect, it } from "vitest";
import {
  askQuestions,
  driveQuestionAnswers,
  expectMet,
  isQuestionAnswered,
  parseQuestionScreen,
  planStep,
  QUESTION_APPEAR_MS,
  QUESTION_RETRY_MS,
  questionCardVisible,
  setOtherText,
  stepQuestionWatch,
  toggleChoice,
  typedText,
  type AskQuestion,
  type QuestionAnswer,
  type QuestionScreen,
} from "../questionPrompt";
import { ENTER, SPACE, TAB } from "../screen";

const RULE = "─".repeat(100);
const HISTORY = ["● Avant de commencer, deux questions.", "", "  Plan :", "  1. choisir le cadre", "  2. écrire les tests", ""];

const FRAMEWORK: AskQuestion = {
  question: "Quel cadre utiliser pour l'interface ?",
  header: "Cadre",
  multiSelect: false,
  options: [
    { label: "React", description: "Bibliothèque de composants" },
    { label: "Vue", description: "Cadre progressif" },
    { label: "Svelte", description: "Compilé, sans DOM virtuel" },
  ],
};
const TESTS: AskQuestion = {
  question: "Quels tests ajouter ?",
  header: "Tests",
  multiSelect: true,
  options: [
    { label: "Unitaires (Vitest)", description: "" },
    { label: "Bout en bout (Playwright)", description: "Plus lent" },
    { label: "Accessibilité", description: "" },
  ],
};
const QUESTIONS = [FRAMEWORK, TESTS];

const FRAMEWORK_SCREEN = [
  ...HISTORY,
  RULE,
  " ←  ☐ Cadre  ☐ Tests  ✔ Submit  →",
  "",
  " Quel cadre utiliser pour l'interface ?",
  "",
  " ❯ 1. React",
  "      Bibliothèque de composants",
  "   2. Vue",
  "      Cadre progressif",
  "   3. Svelte",
  "      Compilé, sans DOM virtuel",
  "   4. Type something.",
  "",
  " Enter to select · Tab/Arrow keys to navigate · Esc to cancel",
  "",
];

const TESTS_SCREEN = [
  RULE,
  " ←  ☒ Cadre  ☐ Tests  ✔ Submit  →",
  "",
  " Quels tests ajouter ?",
  "",
  "   1. [ ] Unitaires (Vitest)",
  " ❯ 2. [✔] Bout en bout (Playwright)",
  "        Plus lent",
  "   3. [ ] Accessibilité",
  "   4. [ ] Type something",
  "   ────────────────",
  "   5. Next",
  "   6. Chat about this",
  "",
  " Enter to select · Space to toggle · Esc to cancel",
];

const REVIEW_SCREEN = [
  RULE,
  " ←  ☒ Cadre  ☒ Tests  ✔ Submit  →",
  "",
  " Review your answers",
  "",
  "  ● Quel cadre utiliser pour l'interface ?",
  "    → Vue",
  "  ● Quels tests ajouter ?",
  "    → Unitaires (Vitest), Accessibilité",
  "",
  " Ready to submit your answers?",
  "",
  " ❯ 1. Submit answers",
  "   2. Cancel",
  "",
];

describe("askQuestions", () => {
  it("lit les questions du tool_input", () => {
    const qs = askQuestions({ toolName: "AskUserQuestion", toolInput: { questions: [{ question: "Q ?", header: "H", options: [{ label: "A" }, { label: "B", description: "d" }], multiSelect: true }] } });
    expect(qs).toEqual([{ question: "Q ?", header: "H", multiSelect: true, options: [{ label: "A", description: "" }, { label: "B", description: "d" }] }]);
  });
  it("refuse un autre outil ou des paramètres illisibles", () => {
    expect(askQuestions({ toolName: "Bash", toolInput: { command: "ls" } })).toBeNull();
    expect(askQuestions({ toolName: "AskUserQuestion", toolInput: {} })).toBeNull();
    expect(askQuestions({ toolName: "AskUserQuestion", toolInput: { questions: [{ question: "Q ?", options: [] }] } })).toBeNull();
    expect(askQuestions({ toolName: "AskUserQuestion", toolInput: { questions: [{ question: "Q ?", options: [{ label: 3 }] }] } })).toBeNull();
    expect(askQuestions(null)).toBeNull();
  });
});

describe("réponses de la carte", () => {
  it("choix unique, multiple et texte libre", () => {
    const empty: QuestionAnswer = { choices: [], other: "" };
    expect(isQuestionAnswered(empty)).toBe(false);
    expect(toggleChoice(FRAMEWORK, { choices: [0], other: "x" }, 2)).toEqual({ choices: [2], other: "" });
    const m = toggleChoice(TESTS, toggleChoice(TESTS, empty, 2), 0);
    expect(m.choices).toEqual([0, 2]);
    expect(toggleChoice(TESTS, m, 2).choices).toEqual([0]);
    expect(setOtherText(FRAMEWORK, { choices: [1], other: "" }, "Solid")).toEqual({ choices: [], other: "Solid" });
    expect(setOtherText(TESTS, { choices: [1], other: "" }, "Charge")).toEqual({ choices: [1], other: "Charge" });
    expect(isQuestionAnswered({ choices: [], other: " x " })).toBe(true);
    expect(typedText(" a\r\nb\tc\x07 ")).toBe("a b c");
  });
});

describe("parseQuestionScreen", () => {
  it("lit une question à choix unique (onglets, descriptions, Autre réponse)", () => {
    const s = parseQuestionScreen(FRAMEWORK_SCREEN, QUESTIONS);
    expect(s).toMatchObject({ kind: "question", index: 0, selected: 0, optionRows: [0, 1, 2], otherRow: 3, nextRow: null });
    expect(s?.rows.map((r) => r.label)).toEqual(["React", "Vue", "Svelte", "Type something."]);
  });

  it("lit une question à choix multiple (cases, Next, Chat about this)", () => {
    const s = parseQuestionScreen(TESTS_SCREEN, QUESTIONS);
    expect(s).toMatchObject({ kind: "question", index: 1, selected: 1, otherRow: 3, nextRow: 4 });
    expect(s?.rows.map((r) => r.checked)).toEqual([false, true, false, false, null, null]);
  });

  it("tolère d'autres cases, le curseur >, un cadre │ et une question coupée", () => {
    const screen = [
      "╭" + "─".repeat(40) + "╮",
      "│ Quels tests ajouter ? Choisis tout ce   │",
      "│ qui compte.                             │",
      "│   1. ☒ Unitaires (Vitest)               │",
      "│ > 2. ☐ Bout en bout (Playwright)        │",
      "│   3. ☐ Accessibilité                    │",
      "│   4. ☐ Autre réponse                    │",
      "╰" + "─".repeat(40) + "╯",
    ];
    const q = { ...TESTS, question: "Quels tests ajouter ? Choisis tout ce qui compte." };
    const s = parseQuestionScreen(screen, [q]);
    expect(s).toMatchObject({ kind: "question", index: 0, selected: 1, otherRow: 3, nextRow: null });
    expect(s?.rows.map((r) => r.checked)).toEqual([true, false, false, false]);
  });

  it("lit un libellé coupé par la largeur du terminal", () => {
    const q: AskQuestion = { ...FRAMEWORK, options: [{ label: "React avec le compilateur et les composants serveur", description: "" }, { label: "Vue", description: "" }] };
    const screen = [" Quel cadre utiliser pour l'interface ?", "", " ❯ 1. React avec le compilateur et", "      les composants serveur", "   2. Vue", "   3. Type something."];
    expect(parseQuestionScreen(screen, [q])).toMatchObject({ kind: "question", otherRow: 2 });
  });

  it("lit l'écran de validation", () => {
    expect(parseQuestionScreen(REVIEW_SCREEN, QUESTIONS)).toMatchObject({ kind: "review", selected: 0, submitRow: 0 });
  });

  it("lit l'écran de validation sans « Ready to submit your answers? » (Claude Code 2.1.3xx)", () => {
    const screen = REVIEW_SCREEN.filter((l) => !l.includes("Ready to submit"));
    expect(parseQuestionScreen(screen, QUESTIONS)).toMatchObject({ kind: "review", selected: 0, submitRow: 0 });
    // Réponses collées aux boutons, sans ligne vide.
    const tight = [RULE, " Review your answers", "", "  ● Quel cadre utiliser pour l'interface ?", "    → Vue", " ❯ 1. Submit answers", "   2. Cancel"];
    expect(parseQuestionScreen(tight, QUESTIONS)).toMatchObject({ kind: "review", submitRow: 0 });
  });

  it("lit l'écran de validation sans aucun titre (Claude Code 2.1.353)", () => {
    const screen = REVIEW_SCREEN.filter((l) => !l.includes("Ready to submit") && !l.includes("Review your answers"));
    expect(parseQuestionScreen(screen, QUESTIONS)).toMatchObject({ kind: "review", selected: 0, submitRow: 0 });
    // Boutons seuls sous les onglets.
    expect(parseQuestionScreen([RULE, " ←  ☒ Cadre  ☒ Tests  ✔ Submit  →", "", " ❯ 1. Submit answers", "   2. Cancel"], QUESTIONS)).toMatchObject({ kind: "review", submitRow: 0 });
  });

  it("refuse ce qui ne correspond pas à la demande", () => {
    // Options différentes.
    const other = FRAMEWORK_SCREEN.map((l) => l.replace("2. Vue", "2. Angular"));
    expect(parseQuestionScreen(other, QUESTIONS)).toBeNull();
    // Autre question.
    expect(parseQuestionScreen(FRAMEWORK_SCREEN, [TESTS])).toBeNull();
    // Simple liste numérotée dans la conversation.
    expect(parseQuestionScreen(HISTORY, QUESTIONS)).toBeNull();
    // Boîte de permission.
    const perm = [RULE, " Bash command", "", "   npm test", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No, and tell Claude what to do differently (esc)", ""];
    expect(parseQuestionScreen(perm, QUESTIONS)).toBeNull();
    // Écran remonté dans l'historique : trop de lignes dessous.
    expect(parseQuestionScreen([...FRAMEWORK_SCREEN, "● Réponse", "  suite", "  suite", "  suite", "  suite", "> "], QUESTIONS)).toBeNull();
    expect(parseQuestionScreen([], QUESTIONS)).toBeNull();
  });
});

describe("planStep", () => {
  const read = (lines: string[]) => parseQuestionScreen(lines, QUESTIONS)!;
  it("choix unique : flèches puis Entrée", () => {
    const s = read(FRAMEWORK_SCREEN);
    const answers = [{ choices: [2], other: "" }, { choices: [0], other: "" }];
    expect(planStep(s, QUESTIONS, answers, [false, false])).toEqual({ keys: "\x1b[B\x1b[B", expect: { type: "cursor", index: 0, row: 2 } });
    const at = { ...s, selected: 2 } as QuestionScreen;
    expect(planStep(at, QUESTIONS, answers, [false, false])).toEqual({ keys: ENTER, expect: { type: "leave", index: 0 }, commit: 0 });
    // Déjà validée et toujours là : écart.
    expect(planStep(at, QUESTIONS, answers, [true, false])).toHaveProperty("fail");
  });
  it("texte libre : ligne Autre réponse, texte, Entrée", () => {
    const s = read(FRAMEWORK_SCREEN);
    const answers = [{ choices: [], other: "Solid" }, { choices: [0], other: "" }];
    expect(planStep(s, QUESTIONS, answers, [false, false])).toMatchObject({ keys: "\x1b[B\x1b[B\x1b[B" });
    const on = { ...s, selected: 3 } as QuestionScreen;
    expect(planStep(on, QUESTIONS, answers, [false, false])).toEqual({ keys: "Solid", expect: { type: "text", index: 0, row: 3, text: "Solid" } });
  });
  it("choix multiple : cases une à une, puis Next", () => {
    const s = read(TESTS_SCREEN);
    const answers = [{ choices: [0], other: "" }, { choices: [0, 2], other: "" }];
    // L'option 1 doit être cochée : le curseur y monte, puis Espace (Entrée si Espace ne fait rien).
    expect(planStep(s, QUESTIONS, answers, [true, false])).toEqual({ keys: "\x1b[A", expect: { type: "cursor", index: 1, row: 0 } });
    const top = { ...s, selected: 0 } as QuestionScreen;
    expect(planStep(top, QUESTIONS, answers, [true, false])).toEqual({ keys: SPACE, alt: ENTER, expect: { type: "checked", index: 1, row: 0, checked: true } });
    // Toutes les cases justes : Next.
    const done = parseQuestionScreen(TESTS_SCREEN.map((l) => l.replace("[✔]", "[ ]").replace("1. [ ]", "1. [x]").replace("3. [ ]", "3. [✔]")), QUESTIONS)!;
    expect(planStep(done, QUESTIONS, answers, [true, false])).toEqual({ keys: "\x1b[B\x1b[B\x1b[B", expect: { type: "cursor", index: 1, row: 4 } });
  });
  it("écran de validation : Submit seulement si tout est répondu", () => {
    const s = read(REVIEW_SCREEN);
    const answers = [{ choices: [0], other: "" }, { choices: [0], other: "" }];
    expect(planStep(s, QUESTIONS, answers, [true, false])).toHaveProperty("fail");
    expect(planStep(s, QUESTIONS, answers, [true, true])).toEqual({ keys: ENTER, expect: { type: "leave", index: -1 }, final: true });
  });
  it("expectMet", () => {
    const s = read(TESTS_SCREEN);
    expect(expectMet({ type: "cursor", index: 1, row: 1 }, s)).toBe(true);
    expect(expectMet({ type: "checked", index: 1, row: 1, checked: true }, s)).toBe(true);
    expect(expectMet({ type: "leave", index: 0 }, s)).toBe(true);
    expect(expectMet({ type: "leave", index: 1 }, s)).toBe(false);
    expect(expectMet({ type: "leave", index: 1 }, null)).toBe(false);
  });
});

// ---- Faux écran de Claude Code, qui réagit aux touches ----------------------------------

interface FakeOpts {
  /** Touche qui coche une case : Espace (par défaut) ou Entrée. */
  toggle?: "space" | "enter";
  /** Ligne Next sous les questions à choix multiple. */
  nextRow?: boolean;
  /** L'écran ne réagit plus aux touches. */
  frozen?: boolean;
  /** Lectures d'écran vide avant que l'écran de validation s'affiche (redessin lent). */
  slowReview?: number;
  /** Écran de validation : actuel (par défaut), ancien (« Ready to submit… ») ou illisible. */
  reviewScreen?: "current" | "legacy" | "untitled" | "unreadable";
}

function fakeClaude(questions: AskQuestion[], opts: FakeOpts = {}) {
  const st = {
    tab: 0,
    cursor: 0,
    checked: questions.map(() => new Set<number>()),
    other: questions.map(() => ""),
    answers: questions.map(() => null as null | string[]),
    closed: false,
    written: [] as string[],
  };
  const review = questions.length > 1;
  const rowsOf = (qi: number) => {
    const q = questions[qi];
    const rows = [...q.options.map((o) => o.label), st.other[qi] || "Type something."];
    if (q.multiSelect && opts.nextRow !== false) rows.push("Next");
    return rows;
  };
  let blank = opts.slowReview ?? 0;
  const render = (): string[] => {
    if (st.closed) return ["● Merci, je continue.", "", "> "];
    if (st.tab === questions.length && blank > 0) {
      blank--;
      return [""];
    }
    const tabs = " ←  " + questions.map((q, i) => `${st.answers[i] ? "☒" : "☐"} ${q.header}`).join("  ") + "  ✔ Submit  →";
    if (st.tab === questions.length) {
      const buttons = ["Submit answers", "Cancel"].map((l, i) => `${i === st.cursor ? " ❯ " : "   "}${i + 1}. ${l}`);
      if (opts.reviewScreen === "unreadable") return [RULE, tabs, "", " Submit?", ""];
      if (opts.reviewScreen === "untitled") return [RULE, tabs, "", ...buttons, "", " Enter to select · Esc to cancel"];
      if (opts.reviewScreen === "legacy") return [RULE, tabs, "", " Review your answers", "", " Ready to submit your answers?", "", ...buttons, ""];
      const summary = questions.flatMap((q, i) => [`  ● ${q.question}`, `    → ${(st.answers[i] ?? []).join(", ")}`]);
      return [RULE, tabs, "", " Review your answers", "", ...summary, "", ...buttons, "", " Enter to select · Esc to cancel"];
    }
    const q = questions[st.tab];
    const rows = rowsOf(st.tab).map((l, i) => {
      const box = q.multiSelect && i <= q.options.length ? `[${st.checked[st.tab].has(i) ? "✔" : " "}] ` : "";
      const line = `${i === st.cursor ? " ❯ " : "   "}${i + 1}. ${box}${l}`;
      const d = q.options[i]?.description;
      return d ? `${line}\n      ${d}` : line;
    });
    return [RULE, ...(review ? [tabs, ""] : []), ` ${q.question}`, "", ...rows.join("\n").split("\n"), "", " Enter to select · Esc to cancel"];
  };
  const advance = (answer: string[]) => {
    st.answers[st.tab] = answer;
    st.tab++;
    st.cursor = 0;
    if (!review && st.tab >= questions.length) st.closed = true;
  };
  const key = (k: string) => {
    if (st.closed) return;
    const q = questions[st.tab];
    const n = st.tab === questions.length ? 2 : rowsOf(st.tab).length;
    const otherRow = q ? q.options.length : -1;
    if (k === "\x1b[A") st.cursor = Math.max(0, st.cursor - 1);
    else if (k === "\x1b[B") st.cursor = Math.min(n - 1, st.cursor + 1);
    else if (k === "\t") {
      st.tab = Math.min(questions.length, st.tab + 1);
      st.cursor = 0;
    } else if (k === "\r") {
      if (!q) {
        if (st.cursor === 0) st.closed = true;
        return;
      }
      if (!q.multiSelect) {
        if (st.cursor === otherRow) {
          if (st.other[st.tab]) advance([st.other[st.tab]]);
        } else advance([q.options[st.cursor].label]);
      } else if (st.cursor === otherRow + 1) {
        advance([...[...st.checked[st.tab]].sort().map((i) => q.options[i]?.label ?? st.other[st.tab])]);
      } else if (opts.toggle === "enter" || st.cursor === otherRow) {
        const set = st.checked[st.tab];
        if (set.has(st.cursor)) set.delete(st.cursor);
        else set.add(st.cursor);
      }
    } else if (k === " " && q?.multiSelect && opts.toggle !== "enter" && st.cursor !== otherRow) {
      const set = st.checked[st.tab];
      if (set.has(st.cursor)) set.delete(st.cursor);
      else set.add(st.cursor);
    } else if (q && st.cursor === otherRow && !k.startsWith("\x1b")) {
      st.other[st.tab] += k;
      if (q.multiSelect) st.checked[st.tab].add(otherRow);
    }
  };
  const write = (data: string) => {
    st.written.push(data);
    if (opts.frozen) return;
    const keys = data.match(/\x1b\[[A-D]|[\s\S]/g) ?? [];
    // Texte libre : envoyé d'un bloc.
    if (keys.length > 1 && !data.includes("\x1b")) {
      key(data);
      return;
    }
    keys.forEach(key);
  };
  return { st, render, write };
}

const io = (fake: ReturnType<typeof fakeClaude>, questions: AskQuestion[]) => ({
  read: () => parseQuestionScreen(fake.render(), questions),
  write: fake.write,
  sleep: () => Promise.resolve(),
});
const fast = { stepMs: 30, pollMs: 0 };

describe("driveQuestionAnswers", () => {
  it("répond à deux questions (choix unique, choix multiple) et valide", async () => {
    const fake = fakeClaude(QUESTIONS);
    const answers = [{ choices: [1], other: "" }, { choices: [0, 2], other: "" }];
    expect(await driveQuestionAnswers(io(fake, QUESTIONS), QUESTIONS, answers, fast)).toEqual({ ok: true });
    expect(fake.st.answers).toEqual([["Vue"], ["Unitaires (Vitest)", "Accessibilité"]]);
    expect(fake.st.closed).toBe(true);
    expect(fake.st.written).toEqual(["\x1b[B", ENTER, " ", "\x1b[B\x1b[B", " ", "\x1b[B\x1b[B", ENTER, ENTER]);
  });

  it("tape une réponse libre (choix unique, une seule question : pas d'écran de validation)", async () => {
    const fake = fakeClaude([FRAMEWORK]);
    const r = await driveQuestionAnswers(io(fake, [FRAMEWORK]), [FRAMEWORK], [{ choices: [], other: "Solid,\nsans doute" }], fast);
    expect(r).toEqual({ ok: true });
    expect(fake.st.answers).toEqual([["Solid, sans doute"]]);
  });

  it("case cochée par Entrée quand Espace ne fait rien ; Autre réponse en choix multiple ; pas de ligne Next (Tab)", async () => {
    const fake = fakeClaude([TESTS, FRAMEWORK], { toggle: "enter", nextRow: false });
    const answers = [{ choices: [1], other: "Charge" }, { choices: [0], other: "" }];
    expect(await driveQuestionAnswers(io(fake, [TESTS, FRAMEWORK]), [TESTS, FRAMEWORK], answers, fast)).toEqual({ ok: true });
    expect(fake.st.checked[0]).toEqual(new Set([1, 3]));
    expect(fake.st.other[0]).toBe("Charge");
    expect(fake.st.written).toContain(TAB);
    expect(fake.st.answers[1]).toEqual(["React"]);
  });

  it("valide même si l'écran de validation met du temps à s'afficher", async () => {
    const fake = fakeClaude(QUESTIONS, { slowReview: 6 });
    const answers = [{ choices: [1], other: "" }, { choices: [0], other: "" }];
    expect(await driveQuestionAnswers(io(fake, QUESTIONS), QUESTIONS, answers, fast)).toEqual({ ok: true });
    expect(fake.st.closed).toBe(true);
  });

  it("valide avec l'ancien écran de validation", async () => {
    const fake = fakeClaude(QUESTIONS, { reviewScreen: "legacy" });
    const answers = [{ choices: [1], other: "" }, { choices: [0], other: "" }];
    expect(await driveQuestionAnswers(io(fake, QUESTIONS), QUESTIONS, answers, fast)).toEqual({ ok: true });
    expect(fake.st.closed).toBe(true);
  });

  it("valide avec l'écran de validation sans titre (Claude Code 2.1.353)", async () => {
    const fake = fakeClaude(QUESTIONS, { reviewScreen: "untitled" });
    const answers = [{ choices: [1], other: "" }, { choices: [0], other: "" }];
    expect(await driveQuestionAnswers(io(fake, QUESTIONS), QUESTIONS, answers, fast)).toEqual({ ok: true });
    expect(fake.st.closed).toBe(true);
  });

  it("échoue (repli sur le terminal) si l'écran de validation reste illisible", async () => {
    const fake = fakeClaude(QUESTIONS, { reviewScreen: "unreadable" });
    const answers = [{ choices: [1], other: "" }, { choices: [0], other: "" }];
    const r = await driveQuestionAnswers(io(fake, QUESTIONS), QUESTIONS, answers, fast);
    expect(r.ok).toBe(false);
    expect(fake.st.closed).toBe(false);
  });

  it("échoue si l'écran ne réagit pas", async () => {
    const fake = fakeClaude(QUESTIONS, { frozen: true });
    const r = await driveQuestionAnswers(io(fake, QUESTIONS), QUESTIONS, [{ choices: [1], other: "" }, { choices: [0], other: "" }], fast);
    expect(r.ok).toBe(false);
  });

  it("échoue si l'écran n'est pas reconnu", async () => {
    const r = await driveQuestionAnswers({ read: () => null, write: () => {}, sleep: () => Promise.resolve() }, QUESTIONS, [{ choices: [1], other: "" }, { choices: [0], other: "" }], fast);
    expect(r).toEqual({ ok: false, reason: "écran des questions introuvable" });
  });

  it("s'arrête si le suivi est abandonné", async () => {
    const fake = fakeClaude(QUESTIONS);
    const r = await driveQuestionAnswers({ ...io(fake, QUESTIONS), cancelled: () => true }, QUESTIONS, [{ choices: [1], other: "" }, { choices: [0], other: "" }], fast);
    expect(r).toEqual({ ok: false, reason: "abandon" });
    expect(fake.st.written).toEqual([]);
  });
});

describe("stepQuestionWatch", () => {
  const shown = parseQuestionScreen(FRAMEWORK_SCREEN, QUESTIONS);
  it("lecture, carte, repli", () => {
    const w = { phase: "reading" as const, since: 0 };
    expect(stepQuestionWatch(w, null, 100)).toBe(w);
    expect(stepQuestionWatch(w, shown, 100)).toEqual({ phase: "shown", other: true });
    expect(stepQuestionWatch(w, null, QUESTION_APPEAR_MS + 1)).toEqual({ phase: "fallback" });
    // L'écran de validation seul ne suffit pas pour ouvrir la carte.
    expect(stepQuestionWatch(w, parseQuestionScreen(REVIEW_SCREEN, QUESTIONS), 100)).toBe(w);
    expect(questionCardVisible({ phase: "fallback" })).toBe(false);
    expect(questionCardVisible(w)).toBe(true);
    expect(questionCardVisible(null)).toBe(false);
  });
  it("réactivation si les questions sont toujours là après l'envoi", () => {
    const w = { phase: "sent" as const, other: true, at: 0 };
    expect(stepQuestionWatch(w, shown, 100)).toBe(w);
    expect(stepQuestionWatch(w, null, QUESTION_RETRY_MS + 1)).toBe(w);
    expect(stepQuestionWatch(w, shown, QUESTION_RETRY_MS + 1)).toEqual({ phase: "shown", other: true });
    expect(questionCardVisible(w)).toBe(true);
    expect(questionCardVisible({ ...w, declined: true })).toBe(false);
  });
  it("repli sur le terminal si l'écran de validation reste après l'envoi", () => {
    const w = { phase: "sent" as const, other: true, at: 0 };
    const review = parseQuestionScreen(REVIEW_SCREEN, QUESTIONS);
    expect(stepQuestionWatch(w, review, 100)).toBe(w);
    expect(stepQuestionWatch(w, review, QUESTION_RETRY_MS + 1)).toEqual({ phase: "fallback" });
    expect(stepQuestionWatch({ ...w, declined: true }, review, QUESTION_RETRY_MS + 1)).toEqual({ ...w, declined: true });
  });
});

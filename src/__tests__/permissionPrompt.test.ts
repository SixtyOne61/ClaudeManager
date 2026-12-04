import { describe, expect, it } from "vitest";
import {
  asConfirm,
  hasDiff,
  isNegativeOption,
  parsePermissionPrompt,
  permissionCardVisible,
  permissionContent,
  PERMISSION_APPEAR_MS,
  PERMISSION_RETRY_MS,
  stepPermissionWatch,
  type PermissionPrompt,
  type PermissionWatch,
} from "../permissionPrompt";
import { answerKeys } from "../terminalPrompt";

const RULE = "─".repeat(100);
/** Haut de l'écran : fin de la conversation au-dessus de la boîte. */
const HISTORY = ["● Je lance les tests.", "", "  Plan :", "  1. lancer les tests", "  2. corriger", ""];

const BASH = [
  ...HISTORY,
  RULE,
  " Bash command",
  "",
  "   npm test",
  "   Run the test suite",
  "",
  " Do you want to proceed?",
  " ❯ 1. Yes",
  "   2. Yes, and don't ask again for npm test commands in C:\\Users\\moi\\Projets\\Site",
  "   3. No, and tell Claude what to do differently (esc)",
  "",
  "",
];

/** Ancien format : boîte encadrée de │ (Claude Code 1.x). */
const BASH_FRAMED = [
  ...HISTORY,
  "╭" + "─".repeat(78) + "╮",
  "│ Bash command" + " ".repeat(65) + "│",
  "│" + " ".repeat(78) + "│",
  "│   git push origin main" + " ".repeat(55) + "│",
  "│   Push to remote" + " ".repeat(61) + "│",
  "│" + " ".repeat(78) + "│",
  "│ Do you want to proceed?" + " ".repeat(54) + "│",
  "│ ❯ 1. Yes" + " ".repeat(69) + "│",
  "│   2. No, and tell Claude what to do differently (esc)" + " ".repeat(24) + "│",
  "╰" + "─".repeat(78) + "╯",
];

const EDIT = [
  ...HISTORY,
  RULE,
  " Edit file",
  " src\\menu.js",
  " ╭──────────────────────────────────────────╮",
  " │ 12   function toggleMenu() {              │",
  " │ 13 -   menu.classList.toggle(\"open\")      │",
  " │ 13 +   menu.classList.toggle(\"is-open\")   │",
  " ╰──────────────────────────────────────────╯",
  " Do you want to make this edit to menu.js?",
  " ❯ 1. Yes",
  "   2. Yes, allow all edits during this session (shift+tab)",
  "   3. No, and tell Claude what to do differently (esc)",
  "",
];

const WRITE = [
  RULE,
  " Create file",
  " src\\notes.md",
  "",
  "  # Notes",
  "",
  " Do you want to create notes.md?",
  "",
  " > 1. Yes",
  "",
  "   2. Yes, allow all edits during this session (shift+tab)",
  "",
  "   3. No, and tell Claude what to do differently (esc)",
  "",
  " Esc to cancel",
];

const WEBFETCH = [
  RULE,
  " Fetch",
  "",
  "   https://docs.example.com/guide",
  "   Claude wants to fetch content from docs.example.com",
  "",
  " Do you want to allow Claude to fetch this content?",
  " ❯ 1. Yes",
  "   2. Yes, and don't ask again for docs.example.com",
  "   3. No, and tell Claude what to do differently (esc)",
];

/** Outil MCP, avec le libellé de l'option 2 coupé sur deux lignes (terminal étroit). */
const MCP = [
  RULE,
  " Tool use",
  "",
  "   github - create_issue(title: \"Menu cassé\", body: \"Sur mobile\") (MCP)",
  "",
  " Do you want to proceed?",
  " ❯ 1. Yes",
  "   2. Yes, and don't ask again for github - create_issue commands in",
  "      C:\\Users\\moi\\Projets\\Site",
  "   3. No, and tell Claude what to do differently (esc)",
];

describe("parsePermissionPrompt", () => {
  it("lit une commande Bash", () => {
    const p = parsePermissionPrompt(BASH)!;
    expect(p.title).toBe("Bash command");
    expect(p.details).toEqual(["  npm test", "  Run the test suite"]);
    expect(p.question).toBe("Do you want to proceed?");
    expect(p.options).toEqual([
      "Yes",
      "Yes, and don't ask again for npm test commands in C:\\Users\\moi\\Projets\\Site",
      "No, and tell Claude what to do differently (esc)",
    ]);
    expect(p.selected).toBe(0);
  });

  it("lit l'ancienne boîte encadrée", () => {
    const p = parsePermissionPrompt(BASH_FRAMED)!;
    expect(p.title).toBe("Bash command");
    expect(p.details).toEqual(["  git push origin main", "  Push to remote"]);
    expect(p.options).toEqual(["Yes", "No, and tell Claude what to do differently (esc)"]);
  });

  it("lit une modification de fichier (cadre intérieur sauté)", () => {
    const p = parsePermissionPrompt(EDIT)!;
    expect(p.title).toBe("Edit file");
    expect(p.details[0]).toBe("src\\menu.js");
    expect(p.details).toHaveLength(4);
    expect(p.details[2]).toContain('13 -   menu.classList.toggle("open")');
    expect(p.question).toBe("Do you want to make this edit to menu.js?");
    expect(p.options[1]).toBe("Yes, allow all edits during this session (shift+tab)");
  });

  it("tolère lignes vides, curseur > et pied", () => {
    const p = parsePermissionPrompt(WRITE)!;
    expect(p.title).toBe("Create file");
    expect(p.question).toBe("Do you want to create notes.md?");
    expect(p.options).toHaveLength(3);
    expect(p.selected).toBe(0);
  });

  it("lit WebFetch", () => {
    const p = parsePermissionPrompt(WEBFETCH)!;
    expect(p.title).toBe("Fetch");
    expect(p.options[1]).toBe("Yes, and don't ask again for docs.example.com");
  });

  it("recolle un libellé coupé sur deux lignes (outil MCP)", () => {
    const p = parsePermissionPrompt(MCP)!;
    expect(p.options).toEqual([
      "Yes",
      "Yes, and don't ask again for github - create_issue commands in C:\\Users\\moi\\Projets\\Site",
      "No, and tell Claude what to do differently (esc)",
    ]);
    expect(p.question).toBe("Do you want to proceed?");
  });

  it("suit le curseur déplacé", () => {
    const moved = BASH.map((l) => l.replace(" ❯ 1. Yes", "   1. Yes").replace("   3. No", " ❯ 3. No"));
    const p = parsePermissionPrompt(moved)!;
    expect(p.selected).toBe(2);
    expect(answerKeys(asConfirm(p), 0)).toBe("\x1b[A\x1b[A\r");
  });

  it("sans ouverture de boîte à l'écran : options lues, titre vide", () => {
    const p = parsePermissionPrompt(BASH.slice(HISTORY.length + 1 + 3))!;
    expect(p.title).toBe("");
    expect(p.options).toHaveLength(3);
  });

  it("ne reconnaît pas une simple liste numérotée", () => {
    expect(parsePermissionPrompt(HISTORY)).toBeNull();
    const list = ["Quelle option préfères-tu ?", "1. Rouge", "2. Bleu", "", "╭────────────╮", "│ >          │", "╰────────────╯"];
    expect(parsePermissionPrompt(list)).toBeNull();
    // Options suivies de trop de lignes : ancienne boîte remontée dans l'historique.
    expect(parsePermissionPrompt([...BASH, "a", "b", "c", "d", "e"])).toBeNull();
    // Numérotation qui ne commence pas à 1.
    expect(parsePermissionPrompt([RULE, " Do you want to proceed?", " ❯ 2. Yes", "   3. No"])).toBeNull();
    expect(parsePermissionPrompt([])).toBeNull();
  });
});

describe("answerKeys sur une boîte de permission", () => {
  it("flèches depuis le curseur puis Entrée", () => {
    const p = asConfirm(parsePermissionPrompt(BASH)!);
    expect(answerKeys(p, 0)).toBe("\r");
    expect(answerKeys(p, 1)).toBe("\x1b[B\r");
    expect(answerKeys(p, 2)).toBe("\x1b[B\x1b[B\r");
  });
});

describe("isNegativeOption", () => {
  it("repère les options qui refusent", () => {
    expect(isNegativeOption("No, and tell Claude what to do differently (esc)")).toBe(true);
    expect(isNegativeOption("No")).toBe(true);
    expect(isNegativeOption("Yes, and don't ask again for npm test commands")).toBe(false);
    expect(isNegativeOption("Nothing")).toBe(false);
  });
});

describe("permissionContent", () => {
  it("lit le contenu selon l'outil", () => {
    expect(permissionContent({ toolName: "Bash", toolInput: { command: "npm test", description: "Tests" } })).toEqual({
      kind: "command",
      command: "npm test",
      description: "Tests",
    });
    expect(permissionContent({ toolName: "Edit", toolInput: { file_path: "C:\\p\\a.js", old_string: "a", new_string: "b" } })).toEqual({
      kind: "file",
      path: "C:\\p\\a.js",
      edit: true,
    });
    expect(permissionContent({ toolName: "Write", toolInput: { file_path: "b.md", content: "x" } })).toEqual({ kind: "file", path: "b.md", edit: false });
    expect(permissionContent({ toolName: "WebFetch", toolInput: { url: "https://x.dev", prompt: "Résume" } })).toEqual({
      kind: "web",
      url: "https://x.dev",
      prompt: "Résume",
    });
    expect(permissionContent({ toolName: "WebSearch", toolInput: { query: "tauri 2" } })).toEqual({ kind: "search", query: "tauri 2" });
    expect(permissionContent({ toolName: "mcp__github__create_issue", toolInput: { title: "Menu" } })).toEqual({
      kind: "json",
      json: '{\n  "title": "Menu"\n}',
    });
  });
  it("sans paramètres lisibles : rien", () => {
    expect(permissionContent({ toolName: "Bash" })).toBeNull();
    expect(permissionContent({ toolName: "Bash", toolInput: { description: "x" } })).toBeNull();
    expect(permissionContent({ toolName: "mcp__x__y", toolInput: {} })).toBeNull();
    expect(permissionContent({ toolName: "Edit", toolInput: "texte" })).toBeNull();
  });
  it("différence de code seulement pour Edit, MultiEdit, Write", () => {
    expect(hasDiff({ toolName: "Edit", toolInput: {} })).toBe(true);
    expect(hasDiff({ toolName: "Bash", toolInput: {} })).toBe(false);
    expect(hasDiff({ toolName: "Write" })).toBe(false);
    expect(hasDiff(null)).toBe(false);
  });
});

describe("stepPermissionWatch", () => {
  const p = parsePermissionPrompt(BASH)!;
  const other: PermissionPrompt = { ...p, title: "Fetch", options: ["Yes", "No"] };

  it("carte d'attente, puis carte, ou repli sur le terminal", () => {
    const reading: PermissionWatch = { phase: "reading", since: 0 };
    expect(permissionCardVisible(reading)).toBe(true);
    expect(stepPermissionWatch(reading, null, 100)).toBe(reading);
    expect(stepPermissionWatch(reading, null, PERMISSION_APPEAR_MS + 1)).toEqual({ phase: "fallback" });
    expect(permissionCardVisible({ phase: "fallback" })).toBe(false);
    const shown = stepPermissionWatch(reading, p, 200);
    expect(shown).toEqual({ phase: "shown", prompt: p, misses: 0 });
    // Même lecture : même objet (pas de rendu inutile).
    expect(stepPermissionWatch(shown, { ...p }, 300)).toBe(shown);
    // Repli puis boîte reconnue : la carte revient.
    expect(stepPermissionWatch({ phase: "fallback" }, p, 5000).phase).toBe("shown");
  });

  it("une lecture vide isolée ne ferme pas la carte", () => {
    let w: PermissionWatch = { phase: "shown", prompt: p, misses: 0 };
    w = stepPermissionWatch(w, null, 0);
    expect(w.phase).toBe("shown");
    w = stepPermissionWatch(w, p, 0);
    expect(w).toEqual({ phase: "shown", prompt: p, misses: 0 });
    w = stepPermissionWatch(stepPermissionWatch(stepPermissionWatch(w, null, 0), null, 0), null, 0);
    expect(w).toEqual({ phase: "closed" });
  });

  it("réponse envoyée : attente, puis réactivation si la boîte reste", () => {
    const answered: PermissionWatch = { phase: "answered", prompt: p, at: 1000, negative: false, misses: 0 };
    expect(permissionCardVisible(answered)).toBe(true);
    const moved = { ...p, selected: 1 };
    expect(stepPermissionWatch(answered, moved, 2000)).toBe(answered);
    expect(stepPermissionWatch(answered, moved, 1000 + PERMISSION_RETRY_MS + 1)).toEqual({ phase: "shown", prompt: moved, misses: 0 });
    // Autre boîte : nouvelle demande.
    expect(stepPermissionWatch(answered, other, 1500)).toEqual({ phase: "shown", prompt: other, misses: 0 });
    // Boîte fermée.
    let w: PermissionWatch = answered;
    for (let i = 0; i < 3; i++) w = stepPermissionWatch(w, null, 1200);
    expect(w).toEqual({ phase: "closed" });
  });

  it("refus : la zone de saisie revient", () => {
    expect(permissionCardVisible({ phase: "answered", prompt: p, at: 0, negative: true, misses: 0 })).toBe(false);
    expect(permissionCardVisible({ phase: "closed" })).toBe(false);
    expect(permissionCardVisible(null)).toBe(false);
  });
});

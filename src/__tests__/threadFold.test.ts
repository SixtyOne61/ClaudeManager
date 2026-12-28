import { describe, expect, it } from "vitest";
import type { ReviewThread } from "../api";
import { isUnfolded, previewText, type ThreadFolds } from "../modules/review/threadFold";

const thread = (more: Partial<ReviewThread> = {}): ReviewThread => ({
  id: "r1",
  file: "src/a.ts",
  lines: [3, 3],
  severity: "blocking",
  status: "open",
  resolutionProposed: false,
  messages: [{ speaker: "reviewer", text: "Bug", at: 0 }],
  pendingForAuthor: false,
  pendingForReviewer: false,
  ...more,
});
const none: ThreadFolds = new Map();

describe("isUnfolded", () => {
  it("déplie un fil bloquant ouvert, même si une résolution est proposée", () => {
    expect(isUnfolded(thread(), none)).toBe(true);
    expect(isUnfolded(thread({ resolutionProposed: true }), none)).toBe(true);
  });

  it("replie suggestion, détail et fil de l'utilisateur", () => {
    expect(isUnfolded(thread({ severity: "suggestion" }), none)).toBe(false);
    expect(isUnfolded(thread({ severity: "nit" }), none)).toBe(false);
    expect(isUnfolded(thread({ id: "c1", severity: null }), none)).toBe(false);
  });

  it("replie un fil bloquant résolu ou obsolète", () => {
    expect(isUnfolded(thread({ status: "resolved" }), none)).toBe(false);
    expect(isUnfolded(thread({ status: "obsolete" }), none)).toBe(false);
  });

  it("garde le choix de l'utilisateur après un rafraîchissement", () => {
    const folds: ThreadFolds = new Map([
      ["r1", false],
      ["r2", true],
    ]);
    // Relus : autres objets, autres lignes, une réponse de plus.
    const messages = [...thread().messages, { speaker: "author" as const, text: "Corrigé", at: 1 }];
    expect(isUnfolded(thread({ lines: [9, 9], messages }), folds)).toBe(false);
    expect(isUnfolded(thread({ id: "r2", severity: "nit", lines: [9, 9], messages }), folds)).toBe(true);
    expect(isUnfolded(thread({ id: "r2", severity: "nit", status: "obsolete" }), folds)).toBe(true);
  });
});

describe("previewText", () => {
  it("retire les marques du Markdown", () => {
    expect(previewText("**Attention** : `total()` ignore la [quantité](https://exemple.fr), _toujours_.")).toBe("Attention : total() ignore la quantité, toujours.");
  });

  it("met titres, listes, citations et code sur une ligne", () => {
    expect(previewText("## Titre\n\n- un\n- **deux**\n  - trois\n\n> cité\n\n```ts\nconst a = 1;\nb();\n```")).toBe("Titre un deux trois cité const a = 1; b();");
    expect(previewText("| a | b |\n|---|---|\n| 1 | `2` |")).toBe("a b 1 2");
    expect(previewText("ligne\nsuite")).toBe("ligne suite");
  });

  it("garde les caractères du texte", () => {
    expect(previewText("si a < b && c_d_e, 2 * 3")).toBe("si a < b && c_d_e, 2 * 3");
    expect(previewText("Rendre `Option<T>` \\*ici\\*")).toBe("Rendre Option<T> *ici*");
  });

  it("coupe un long message, accepte un message vide", () => {
    expect(previewText("mot ".repeat(500)).length).toBeLessThan(310);
    expect(previewText("")).toBe("");
  });
});

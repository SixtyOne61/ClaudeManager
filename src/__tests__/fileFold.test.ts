import { describe, expect, it } from "vitest";
import { autoFold, isFileOpen } from "../modules/review/fileFold";

const lock = { path: "Cargo.lock", folded: "lock" } as const;
const code = { path: "a.ts", folded: null };
const open = { id: "open", status: "open" } as const;
const resolved = { id: "resolved", status: "resolved" } as const;
const obsolete = { id: "obsolete", status: "obsolete" } as const;
const none = new Map<string, boolean>();
const noText = new Map<string, string>();

describe("repli des fichiers d'une review", () => {
  it("replie d'office un fichier de lock, pas le code", () => {
    expect(autoFold(lock, [], noText)).toBe("lock");
    expect(isFileOpen(lock, [], none, noText)).toBe(false);
    expect(isFileOpen(code, [], none, noText)).toBe(true);
  });

  it("ne replie pas d'office un fichier qui porte un fil ouvert, puis si une fois le fil fermé", () => {
    expect(autoFold(lock, [resolved, open], noText)).toBeNull();
    expect(isFileOpen(lock, [resolved, open], none, noText)).toBe(true);
    expect(autoFold(lock, [resolved, obsolete], noText)).toBe("lock");
    expect(isFileOpen(lock, [resolved, obsolete], none, noText)).toBe(false);
  });

  it("suit d'abord le choix de l'utilisateur, fichier par fichier", () => {
    const folds = new Map([["Cargo.lock", false]]);
    expect(isFileOpen(lock, [open], folds, noText)).toBe(false);
    expect(isFileOpen({ ...lock, path: "yarn.lock" }, [open], folds, noText)).toBe(true);
    // Déplié à la main, ou pour montrer un fil résolu.
    expect(isFileOpen(lock, [resolved], new Map([["Cargo.lock", true]]), noText)).toBe(true);
  });

  it("replie un fichier lu, même avec un fil ouvert, jusqu'à ce qu'on le déplie", () => {
    expect(isFileOpen(code, [open], none, noText, true)).toBe(false);
    expect(isFileOpen(code, [open], new Map([["a.ts", true]]), noText, true)).toBe(true);
  });

  it("reste déplié pendant une réponse, même si le fil devient obsolète", () => {
    const typed = new Map([["obsolete", "Et si"]]);
    expect(autoFold(lock, [obsolete], typed)).toBeNull();
    expect(isFileOpen(lock, [obsolete], none, typed)).toBe(true);
    // Replié par l'utilisateur, texte effacé, ou réponse dans un autre fil.
    expect(isFileOpen(lock, [obsolete], new Map([["Cargo.lock", false]]), typed)).toBe(false);
    expect(isFileOpen(lock, [obsolete], none, new Map([["obsolete", " "]]))).toBe(false);
    expect(isFileOpen(lock, [resolved], none, typed)).toBe(false);
  });
});

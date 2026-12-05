import { describe, expect, it } from "vitest";
import { applyFilePick, fileMention, mentionQuery, rankFiles, toFileEntries } from "../fileMentions";

describe("mentionQuery", () => {
  it("repère `@` en début de texte ou après un blanc", () => {
    expect(mentionQuery("@")).toEqual({ start: 0, query: "" });
    expect(mentionQuery("regarde @src/ap")).toEqual({ start: 8, query: "src/ap" });
    expect(mentionQuery("ligne\n@rea")).toEqual({ start: 6, query: "rea" });
  });

  it("ignore les adresses, les mentions finies et ce qui suit le curseur", () => {
    expect(mentionQuery("moi@exemple.fr")).toBeNull();
    expect(mentionQuery("@src/App.tsx ")).toBeNull();
    expect(mentionQuery('@"a b.txt"')).toBeNull();
    expect(mentionQuery("voir @ap puis la suite", 8)).toEqual({ start: 5, query: "ap" });
  });
});

describe("applyFilePick", () => {
  it("remplace la requête par la mention et garde la suite", () => {
    expect(applyFilePick("voir @ap", 5, 8, "src/App.tsx")).toEqual({ text: "voir @src/App.tsx ", caret: 18 });
    expect(applyFilePick("voir @ap   et ça", 5, 8, "src/App.tsx")).toEqual({ text: "voir @src/App.tsx et ça", caret: 18 });
  });

  it("met entre guillemets un chemin avec un blanc", () => {
    expect(fileMention("src/pages/Mentions légales.tsx")).toBe('@"src/pages/Mentions légales.tsx"');
    expect(fileMention("src/App.tsx")).toBe("@src/App.tsx");
  });
});

describe("rankFiles", () => {
  const entries = toFileEntries(["README.md", "src/App.tsx", "src/components/AppHeader.tsx", "src/api.ts", "src-tauri/src/lib.rs"]);
  const paths = (q: string) => rankFiles(entries, q, 10).map((e) => e.path);

  it("nom de fichier d'abord, le plus court en tête", () => {
    expect(paths("app")).toEqual(["src/App.tsx", "src/components/AppHeader.tsx"]);
  });

  it("cherche aussi dans le chemin, barres obliques comprises", () => {
    expect(paths("tauri lib")).toEqual(["src-tauri/src/lib.rs"]);
    expect(paths("comp/app")).toEqual(["src/components/AppHeader.tsx"]);
    expect(paths("comp\\app")).toEqual(["src/components/AppHeader.tsx"]);
  });

  it("requête vide : liste reçue, coupée à la limite", () => {
    expect(rankFiles(entries, "", 2).map((e) => e.path)).toEqual(["README.md", "src/App.tsx"]);
  });
});

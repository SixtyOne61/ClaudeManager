import { describe, expect, it } from "vitest";
import { highlightDiff, infoLang, keptClasses, langFromPath, splitHighlightedLines } from "../highlight";
import hljs from "../hljs";
import type { DiffLine } from "../conversation";

describe("infoLang", () => {
  it("premier mot de la chaîne d'information, en minuscules", () => {
    expect(infoLang("TS title=x.ts")).toBe("ts");
    expect(infoLang(" bash ")).toBe("bash");
    expect(infoLang(undefined)).toBe("");
    expect(infoLang("")).toBe("");
  });
});

describe("langFromPath", () => {
  it("langage d'après l'extension (chemins Windows ou Unix)", () => {
    expect(langFromPath("C:\\Projet\\src\\App.TSX")).toBe("typescript");
    expect(langFromPath("/srv/app/main.rs")).toBe("rust");
    expect(langFromPath("Cargo.toml")).toBe("ini");
    expect(langFromPath("index.html")).toBe("xml");
    expect(langFromPath("script.ps1")).toBe("powershell");
  });
  it("rien sans extension connue", () => {
    expect(langFromPath(null)).toBeNull();
    expect(langFromPath("Makefile")).toBeNull();
    expect(langFromPath("notes.txt")).toBeNull();
    expect(langFromPath("C:\\dossier.ts\\LISEZMOI")).toBeNull();
  });
  it("chaque langage visé est enregistré dans le moteur", () => {
    for (const p of ["a.ts", "a.js", "a.rs", "a.py", "a.c", "a.cpp", "a.cs", "a.json", "a.yaml", "a.toml", "a.sh", "a.ps1", "a.sql", "a.html", "a.css", "a.md", "a.diff", "a.go", "a.java"]) {
      expect(hljs.getLanguage(langFromPath(p)!), p).toBeTruthy();
    }
    for (const alias of ["tsx", "ts", "js", "jsx", "rs", "py", "cs", "yml", "toml", "sh", "ps1", "html", "md", "golang", "c++"]) {
      expect(hljs.getLanguage(alias), alias).toBeTruthy();
    }
  });
});

describe("keptClasses", () => {
  it("garde language-… sur un code et les classes hljs", () => {
    expect(keptClasses("CODE", "hljs language-bash")).toBe("hljs language-bash");
    expect(keptClasses("SPAN", "hljs-keyword")).toBe("hljs-keyword");
    expect(keptClasses("SPAN", "hljs-title function_")).toBe("hljs-title function_");
  });
  it("retire tout le reste", () => {
    expect(keptClasses("SPAN", "language-bash")).toBe("");
    expect(keptClasses("DIV", "danger hljs")).toBe("hljs");
    expect(keptClasses("SPAN", "function_")).toBe("");
    expect(keptClasses("CODE", "language-x\" onclick")).toBe("");
  });
});

describe("splitHighlightedLines", () => {
  it("referme et rouvre les spans ouverts en fin de ligne", () => {
    const html = 'a <span class="hljs-comment">/* x\ny */</span> b\nc';
    expect(splitHighlightedLines(html)).toEqual(['a <span class="hljs-comment">/* x</span>', '<span class="hljs-comment">y */</span> b', "c"]);
  });
  it("spans imbriqués", () => {
    const html = '<span class="a"><span class="b">1\n2</span>3</span>';
    expect(splitHighlightedLines(html)).toEqual(['<span class="a"><span class="b">1</span></span>', '<span class="a"><span class="b">2</span>3</span>']);
  });
  it("le texte des lignes est conservé", () => {
    const code = 'const s = `a\nb`; // fin\nlet x = 1;';
    const lines = splitHighlightedLines(hljs.highlight(code, { language: "typescript" }).value);
    expect(lines.map((l) => l.replace(/<[^>]+>/g, ""))).toEqual(["const s = `a", "b`; // fin", "let x = 1;"]);
  });
});

describe("highlightDiff", () => {
  const mark = (code: string) => code.split("\n").map((l) => `[${l}]`).join("\n");
  it("côté ancien pour « - », côté nouveau pour « + » et « », null pour « ~ »", () => {
    const lines: DiffLine[] = [
      { op: " ", text: "a" },
      { op: "-", text: "b" },
      { op: "+", text: "c" },
      { op: "~", text: "" },
      { op: "+", text: "d" },
    ];
    expect(highlightDiff(lines, mark)).toEqual(["[a]", "[b]", "[c]", null, "[d]"]);
  });
  it("chaque modification est colorée d'un seul tenant par côté", () => {
    const calls: string[] = [];
    const lines: DiffLine[] = [
      { op: " ", text: "x" },
      { op: "-", text: "old" },
      { op: "+", text: "new" },
      { op: " ", text: "y" },
    ];
    highlightDiff(lines, (c) => (calls.push(c), c));
    expect(calls).toEqual(["x\nold\ny", "x\nnew\ny"]);
  });
  it("commentaire sur plusieurs lignes coloré sur chaque ligne", () => {
    const lines: DiffLine[] = [
      { op: "+", text: "/* début" },
      { op: "+", text: "fin */ let a = 1;" },
    ];
    const out = highlightDiff(lines, (c) => hljs.highlight(c, { language: "javascript" }).value);
    expect(out[1]).toMatch(/^<span class="hljs-comment">fin \*\/<\/span>/);
  });
});

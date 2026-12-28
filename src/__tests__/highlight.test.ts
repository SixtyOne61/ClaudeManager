import { describe, expect, it } from "vitest";
import { parseUnified } from "../diff";
import { highlightDiff, highlightRows, infoLang, keptClasses, langFromPath, MAX_COLORED_CHARS, MAX_COLORED_LINE, splitHighlightedLines } from "../highlight";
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

describe("highlightRows", () => {
  const ts = (code: string) => hljs.highlight(code, { language: "typescript", ignoreIllegals: true }).value;
  const plain = (html: string) =>
    html
      .replace(/<[^>]*>/g, "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#x27;/g, "'")
      .replace(/&amp;/g, "&");
  const marked = (html: string) => [...html.matchAll(/<mark class="review-word">(.*?)<\/mark>/g)].map((m) => plain(m[1]));
  /** Lignes du diff et leur HTML ; vérifie que le texte est intact et les balises bien imbriquées. */
  const color = (...lines: string[]) => {
    const rows = parseUnified(["@@ -1 +1 @@", ...lines].join("\n"));
    const html = highlightRows(rows, ts)!;
    return rows.filter((r) => r.kind !== "hunk").map((r) => {
      const h = html.get(r)!;
      expect(plain(h)).toBe(r.text);
      const open: string[] = [];
      for (const [, close, name] of h.matchAll(/<(\/?)(\w+)[^>]*>/g)) {
        if (close) expect(open.pop()).toBe(name);
        else open.push(name);
      }
      expect(open).toEqual([]);
      // Mêmes mots surlignés qu'en texte brut.
      expect(marked(h).join("")).toBe((r.segs ?? []).filter((s) => s.changed).map((s) => s.text).join(""));
      return h;
    });
  };

  it("mot modifié à cheval sur deux couleurs : un surlignage par couleur", () => {
    const rows = parseUnified("@@ -1 +1 @@\n-ab cd\n+ab cd");
    rows[1].segs = [{ text: "a", changed: false }, { text: "b c", changed: true }, { text: "d", changed: false }];
    const html = highlightRows(rows, (c) => c.replace(/ab/g, '<span class="x">ab</span>'))!;
    expect(html.get(rows[1])).toBe('<span class="x">a<mark class="review-word">b</mark></span><mark class="review-word"> c</mark>d');
    color('-const a = f(1, "x");', '+const a = f("y", 2);');
  });
  it("entités HTML entières", () => {
    const [del, add] = color("-if (a < b && c) return x;", "+if (a > b && c) return x;");
    expect(del).toContain('<mark class="review-word">&lt;</mark>');
    expect(add).toContain('<mark class="review-word">&gt;</mark>');
    color("-const s = '&lt;' + \"<b>\";", "+const s = '&gt;' + \"<i>\";");
  });
  it("le code n'apporte aucune balise", () => {
    const [html] = color('+x("<img src=x onerror=alert(1)></span><mark>");');
    expect(html.replace(/<\/?(span|mark)( class="[\w -]+")?>/g, "")).not.toMatch(/[<>]/);
  });
  it("commentaire sur plusieurs lignes, avec un mot modifié", () => {
    const out = color(" /* début", "-ancien texte du milieu", "+nouveau texte du milieu", " fin */ let a = 1;");
    for (const h of out) expect(h).toMatch(/^<span class="hljs-comment">/);
    expect(marked(out[2])).toEqual(["nouveau"]);
  });
  it("chaque bloc est coloré à part", () => {
    const rows = parseUnified("@@ -1 +1 @@\n+/* pas fermé\n@@ -9 +9 @@\n+let a;");
    const html = highlightRows(rows, ts)!;
    expect(html.get(rows[3])).toContain("hljs-keyword");
    expect(html.has(rows[2])).toBe(false);
  });
  it("ligne sans vis-à-vis ou vide : colorée, sans surlignage", () => {
    const out = color("+let a = 1;", "+", " let b;");
    expect(out.join("")).not.toContain("<mark");
    expect(out[1]).toBe("");
  });
  it("emoji remplacé par un autre : jamais coupé en deux", () => {
    expect(marked(color('-let a = "ok 😀";', '+let a = "ok 😁";')[1])).toEqual(["😁"]);
  });
  it("diff trop gros ou ligne trop longue : texte brut", () => {
    const same = (code: string) => code;
    const diff = (...lines: string[]) => parseUnified("@@ -1 +1 @@\n" + lines.map((l) => "+" + l).join("\n"));
    const full = Array.from({ length: MAX_COLORED_CHARS / 1000 }, () => "a".repeat(1000));
    expect(highlightRows(diff(...full), same)).not.toBeNull();
    expect(highlightRows(diff(...full, "a"), same)).toBeNull();
    expect(highlightRows(diff("a".repeat(MAX_COLORED_LINE)), same)).not.toBeNull();
    expect(highlightRows(diff("a".repeat(MAX_COLORED_LINE + 1)), same)).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { FR, defaultLanguage, format, resolveLanguage, variablesOf, type MessageKey } from "../i18n";
import { EN } from "../i18n/en";

describe("defaultLanguage", () => {
  it("prend l'anglais quand le système est en anglais", () => {
    expect(defaultLanguage(["en-US", "fr-FR"])).toBe("en");
    expect(defaultLanguage(["en"])).toBe("en");
    expect(defaultLanguage(["EN_gb"])).toBe("en");
  });
  it("prend le français sinon", () => {
    expect(defaultLanguage(["fr-FR", "en-US"])).toBe("fr");
    expect(defaultLanguage(["de-DE"])).toBe("fr");
    expect(defaultLanguage([])).toBe("fr");
  });
});

describe("resolveLanguage", () => {
  it("garde la langue choisie, français compris", () => {
    expect(resolveLanguage("fr", ["en-US"])).toBe("fr");
    expect(resolveLanguage("de", ["en-US"])).toBe("de");
  });
  it("suit le système quand rien n'est choisi", () => {
    expect(resolveLanguage(null, ["en-US"])).toBe("en");
    expect(resolveLanguage(undefined, ["ja-JP"])).toBe("fr");
  });
});

describe("catalogue anglais", () => {
  const keys = Object.keys(FR) as MessageKey[];
  it("a exactement les clés du français", () => {
    expect(Object.keys(EN).sort()).toEqual([...keys].sort());
  });
  it("garde les variables de chaque texte et se met en forme", () => {
    const bad = keys.filter((k) => {
      const a = [...variablesOf(FR[k])].sort();
      const b = [...variablesOf(EN[k])].sort();
      if (a.join() !== b.join()) return true;
      try {
        format(EN[k], Object.fromEntries(a.map((v) => [v, 1])));
        return false;
      } catch {
        return true;
      }
    });
    expect(bad).toEqual([]);
  });
});

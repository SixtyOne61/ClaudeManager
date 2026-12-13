import { describe, expect, it, vi } from "vitest";

const languageRead = vi.fn(async () => null);
const languageWrite = vi.fn(async () => {});
const claudeAsk = vi.fn(async () => "{}");
vi.mock("../api", () => ({
  api: { languageRead, languageWrite, claudeAsk, claudeCancel: vi.fn(async () => {}) },
  errorMessage: (e: unknown) => String(e),
}));

const { startTranslation, translationRunning, getTranslationJob, hashText, validTranslation, extractJson } = await import(
  "../i18n/translate"
);

describe("startTranslation", () => {
  it("un second appel pendant la lecture du fichier ne lance pas une autre traduction", async () => {
    const first = startTranslation("de", "Deutsch");
    expect(translationRunning()).toBe(true);
    const second = startTranslation("de", "Deutsch");
    await Promise.all([first, second]);
    expect(languageRead).toHaveBeenCalledTimes(1);
    expect(getTranslationJob()?.finished).not.toBeNull();
  });
});

describe("hashText", () => {
  it("est stable, sur 8 chiffres hexadécimaux, et change avec le texte", () => {
    expect(hashText("Bonjour")).toBe(hashText("Bonjour"));
    expect(hashText("Bonjour")).toMatch(/^[0-9a-f]{8}$/);
    expect(hashText("")).toMatch(/^[0-9a-f]{8}$/);
    expect(hashText("Bonjour")).not.toBe(hashText("Bonjour !"));
  });
});

describe("validTranslation", () => {
  it("accepte une traduction qui garde les mêmes variables", () => {
    expect(validTranslation("Bonjour {name}", "Hello {name}")).toBe(true);
    expect(validTranslation("{n, plural, one {# fichier} other {# fichiers}}", "{n, plural, one {# file} other {# files}}")).toBe(true);
  });

  it("refuse un texte vide, une variable perdue, renommée ou ajoutée", () => {
    expect(validTranslation("Bonjour", "  ")).toBe(false);
    expect(validTranslation("Bonjour {name}", "Hello")).toBe(false);
    expect(validTranslation("Bonjour {name}", "Hello {nom}")).toBe(false);
    expect(validTranslation("Bonjour", "Hello {name}")).toBe(false);
  });

  it("refuse un texte qui ne se met pas en forme", () => {
    expect(validTranslation("Bonjour {name}", "Hello {name")).toBe(false);
  });
});

describe("extractJson", () => {
  it("lit l'objet JSON, même entouré d'un bloc de code ou de texte", () => {
    expect(extractJson('{"a": 1}')).toEqual({ a: 1 });
    expect(extractJson('Voici :\n```json\n{"a": {"b": 2}}\n```')).toEqual({ a: { b: 2 } });
  });

  it("échoue sans objet JSON", () => {
    expect(() => extractJson("pas de JSON")).toThrow();
    expect(() => extractJson("} puis {")).toThrow();
  });
});

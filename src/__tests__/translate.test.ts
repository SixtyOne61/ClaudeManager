import { describe, expect, it, vi } from "vitest";

const languageRead = vi.fn(async () => null);
const languageWrite = vi.fn(async () => {});
const claudeAsk = vi.fn(async () => "{}");
vi.mock("../api", () => ({
  api: { languageRead, languageWrite, claudeAsk, claudeCancel: vi.fn(async () => {}) },
  errorMessage: (e: unknown) => String(e),
}));

const { startTranslation, translationRunning, getTranslationJob } = await import("../i18n/translate");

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

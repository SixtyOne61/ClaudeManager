import { describe, expect, it } from "vitest";
import { exportFileName } from "../conversationExport";

describe("exportFileName", () => {
  it("garde le titre et ajoute .md", () => {
    expect(exportFileName("Corrige le menu mobile")).toBe("Corrige le menu mobile.md");
  });
  it("retire les caractères interdits et les retours à la ligne", () => {
    expect(exportFileName('a/b\\c:"d" <e>|f?*\ng')).toBe("a b c d e f g.md");
  });
  it("coupe les titres trop longs sans finir par un point ou un espace", () => {
    const name = exportFileName("x".repeat(79) + ". suite");
    expect(name).toBe("x".repeat(79) + ".md");
  });
  it("donne un nom par défaut", () => {
    expect(exportFileName("  ")).toBe("conversation.md");
    expect(exportFileName("???")).toBe("conversation.md");
    expect(exportFileName("NUL")).toBe("NUL_.md");
  });
});

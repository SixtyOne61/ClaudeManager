import { describe, expect, it } from "vitest";
import { errorDetails, errorTexts, thrownMessage } from "../errorReport";

const at = new Date("2026-12-30T12:00:00Z");

describe("errorTexts", () => {
  it("suit la langue de l'interface, le français sinon", () => {
    expect(errorTexts(() => "en").reload).toBe("Reload");
    expect(errorTexts(() => "fr").reload).toBe("Recharger");
    expect(errorTexts(() => "de").reload).toBe("Recharger");
  });
  it("reste lisible si la langue ne peut pas être lue", () => {
    const broken = () => {
      throw new Error("traductions");
    };
    expect(errorTexts(broken).reload).toBe("Recharger");
  });
});

describe("thrownMessage", () => {
  it("accepte n'importe quelle valeur lancée", () => {
    expect(thrownMessage(new Error("oups"))).toBe("oups");
    expect(thrownMessage(new TypeError())).toBe("TypeError");
    expect(thrownMessage("texte")).toBe("texte");
    expect(thrownMessage(null)).toBe("null");
    expect(thrownMessage(Object.create(null))).toBe("?");
  });
});

describe("errorDetails", () => {
  it("donne la version, la date, le message et les piles", () => {
    const text = errorDetails(new Error("oups"), "\n    at TerminalView\n    at App", { version: "1.2.3", at });
    expect(text).toContain("Claude Manager 1.2.3 - 2026-12-30T12:00:00.000Z");
    expect(text).toContain("oups");
    expect(text).toContain("errorReport.test");
    expect(text).toContain("Components:\n    at TerminalView\n    at App");
  });
  it("se passe de ce qui manque", () => {
    expect(errorDetails(null, null, { version: null, at })).toBe("Claude Manager ? - 2026-12-30T12:00:00.000Z\n\nnull");
  });
});

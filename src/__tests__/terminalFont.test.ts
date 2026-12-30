import { describe, expect, it } from "vitest";
import type { Config } from "../api";
import { TERMINAL_FONT_MAX, TERMINAL_FONT_MIN, fittingFontSize, terminalFontSize } from "../terminalFont";

const size = (n: number) => terminalFontSize({ terminalFontSize: n } as Config);

describe("terminalFontSize", () => {
  it("garde une taille permise", () => {
    expect(size(13)).toBe(13);
  });

  it("borne une valeur modifiée à la main dans config.json", () => {
    expect(size(0)).toBe(TERMINAL_FONT_MIN);
    expect(size(200)).toBe(TERMINAL_FONT_MAX);
  });
});

describe("fittingFontSize", () => {
  /** Terminal de `w` × `h` pixels. */
  const pane = (w: number, h: number) => (size: number) => ({ cols: Math.floor(w / (size * 0.6)), rows: Math.floor(h / (size * 1.2)) });

  it("garde la taille choisie s'il y a la place", () => {
    expect(fittingFontSize(20, pane(1000, 600))).toBe(20);
  });

  it("réduit une taille agrandie jusqu'à la place minimale", () => {
    expect(fittingFontSize(20, pane(700, 600))).toBe(16);
    expect(fittingFontSize(20, pane(1000, 330))).toBe(15);
  });

  it("ne descend pas sous la taille par défaut, et ne touche pas une taille plus petite", () => {
    expect(fittingFontSize(20, pane(300, 100))).toBe(13);
    expect(fittingFontSize(10, pane(300, 100))).toBe(10);
  });

  it("garde la taille choisie si rien n'est mesurable", () => {
    expect(fittingFontSize(20, () => undefined)).toBe(20);
  });
});

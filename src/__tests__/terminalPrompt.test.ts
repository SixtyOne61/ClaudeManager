import { describe, expect, it } from "vitest";
import { answerKeys, parseConfirmPrompt } from "../terminalPrompt";
import { SWITCH_MODEL_SCREEN } from "../__fixtures__/terminalScreens";

const SCREEN = SWITCH_MODEL_SCREEN;

describe("parseConfirmPrompt", () => {
  it("lit la boîte de confirmation de /model", () => {
    const p = parseConfirmPrompt(SCREEN);
    expect(p?.title).toBe("Switch model?");
    expect(p?.options).toEqual(["Yes, switch to Opus 5.5", "No, go back"]);
    expect(p?.selected).toBe(0);
    expect(answerKeys(p!, 1)).toBe("\x1b[B\r");
  });
  it("renvoie null sans pied de boîte", () => {
    expect(parseConfirmPrompt(SCREEN.slice(0, -1))).toBeNull();
  });
});

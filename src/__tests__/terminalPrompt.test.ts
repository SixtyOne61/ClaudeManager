import { describe, expect, it } from "vitest";
import { answerKeys, parseConfirmPrompt } from "../terminalPrompt";

const SCREEN = [
  "────────────────────────────────────────",
  "  Switch model?",
  "  Your next response will be slower and use more tokens",
  "  ❯ 1. Yes, switch to Opus 5.5",
  "    2. No, go back",
  "  Enter to confirm · Esc to cancel",
];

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

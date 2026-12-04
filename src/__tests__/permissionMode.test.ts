import { describe, expect, it } from "vitest";
import { modeFromOutput, modeFromTerminal } from "../permissionMode";
import {
  OUTPUT_ACCEPT_EDITS,
  OUTPUT_AUTO,
  OUTPUT_BYPASS,
  OUTPUT_DEFAULT,
  OUTPUT_PLAN,
  OUTPUT_REPLY,
} from "../__fixtures__/terminalScreens";

describe("modeFromTerminal", () => {
  it("lit l'indicateur sous la zone de saisie, séquences ANSI comprises", () => {
    expect(modeFromTerminal(OUTPUT_ACCEPT_EDITS)).toBe("acceptEdits");
    expect(modeFromTerminal(OUTPUT_PLAN)).toBe("plan");
    expect(modeFromTerminal(OUTPUT_AUTO)).toBe("auto");
    expect(modeFromTerminal(OUTPUT_BYPASS)).toBe("bypassPermissions");
  });
  it("garde le dernier indicateur de la sortie", () => {
    expect(modeFromTerminal(OUTPUT_ACCEPT_EDITS + OUTPUT_REPLY + OUTPUT_PLAN)).toBe("plan");
  });
  it("null sans indicateur", () => {
    expect(modeFromTerminal(OUTPUT_REPLY)).toBeNull();
    expect(modeFromTerminal(OUTPUT_DEFAULT)).toBeNull();
    // Le texte seul ne suffit pas : il faut « on (shift+tab ».
    expect(modeFromTerminal("Claude parle du plan mode dans sa réponse")).toBeNull();
  });
});

describe("modeFromOutput", () => {
  it("mode normal reconnu à l'aide des raccourcis, seulement juste après un Maj+Tab", () => {
    expect(modeFromOutput(OUTPUT_DEFAULT, true)).toBe("default");
    expect(modeFromOutput(OUTPUT_DEFAULT, false)).toBeNull();
  });
  it("un indicateur l'emporte sur l'aide des raccourcis", () => {
    expect(modeFromOutput(OUTPUT_DEFAULT + OUTPUT_PLAN, true)).toBe("plan");
    expect(modeFromOutput(OUTPUT_PLAN, false)).toBe("plan");
  });
  it("null pour une sortie sans rapport", () => {
    expect(modeFromOutput(OUTPUT_REPLY, true)).toBeNull();
  });
});

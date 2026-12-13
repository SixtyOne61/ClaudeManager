import { describe, expect, it } from "vitest";
import { upReducer } from "../terminalUp";

describe("Terminal remonté par-dessus la conversation", () => {
  it("une remontée automatique ne remplace pas une ouverture manuelle", () => {
    expect(upReducer("manual", { type: "raise", reason: "permission" })).toBe("manual");
    expect(upReducer("command", { type: "raise", reason: "permission" })).toBe("permission");
    expect(upReducer(null, { type: "raise", reason: "command" })).toBe("command");
  });

  it("un repli ne remonte le terminal que s'il est caché", () => {
    expect(upReducer(null, { type: "fallback", reason: "question" })).toBe("question");
    expect(upReducer("command", { type: "fallback", reason: "question" })).toBe("command");
    expect(upReducer("manual", { type: "fallback", reason: "launch" })).toBe("manual");
  });

  it("redescend s'il était remonté tout seul, jamais après une ouverture manuelle", () => {
    expect(upReducer("permission", { type: "lower" })).toBeNull();
    expect(upReducer("manual", { type: "lower" })).toBe("manual");
  });

  it("avec une raison, redescend seulement s'il était remonté pour elle", () => {
    expect(upReducer("command", { type: "lower", reason: "command" })).toBeNull();
    expect(upReducer("launch", { type: "lower", reason: "command" })).toBe("launch");
    expect(upReducer("manual", { type: "lower", reason: "command" })).toBe("manual");
  });

  it("le choix de l'utilisateur s'applique tel quel", () => {
    expect(upReducer("manual", { type: "set", up: null })).toBeNull();
    expect(upReducer(null, { type: "set", up: "permission" })).toBe("permission");
  });
});

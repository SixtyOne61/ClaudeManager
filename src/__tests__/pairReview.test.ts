import { describe, expect, it } from "vitest";
import { parsePairReview } from "../modules/review/command";

describe("parsePairReview", () => {
  it("reconnaît /pair-review seul", () => {
    expect(parsePairReview("/pair-review")).toEqual({ agent: null });
    expect(parsePairReview("  /pair-review  ")).toEqual({ agent: null });
  });

  it("reconnaît le nom du reviewer, espaces autour ignorés", () => {
    expect(parsePairReview("/pair-review securite")).toEqual({ agent: "securite" });
    expect(parsePairReview("/pair-review  securite  ")).toEqual({ agent: "securite" });
    expect(parsePairReview("/pair-review\tperfs-unreal")).toEqual({ agent: "perfs-unreal" });
  });

  it("laisse passer le reste à Claude Code", () => {
    expect(parsePairReview("/pair-reviewer")).toBeNull();
    expect(parsePairReview("/review")).toBeNull();
    expect(parsePairReview("relance /pair-review")).toBeNull();
  });
});

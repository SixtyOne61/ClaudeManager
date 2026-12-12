import { describe, expect, it } from "vitest";
import { applyReviewerPick, parsePairReview, reviewerMenuItems, reviewerQuery } from "../modules/review/command";
import { slashQuery } from "../slashCommands";
import type { ReviewerAgent } from "../api";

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

const agent = (name: string, extra: Partial<ReviewerAgent> = {}): ReviewerAgent => ({
  name,
  description: `Reviewer ${name}`,
  model: null,
  location: "project",
  path: `.claude/agents/${name}.md`,
  masked: false,
  error: null,
  ...extra,
});

describe("reviewerQuery", () => {
  it("ouvre le menu après `/pair-review ` et donne le nom en cours de frappe", () => {
    expect(reviewerQuery("/pair-review ")).toBe("");
    expect(reviewerQuery("/pair-review se")).toBe("se");
    expect(reviewerQuery("/pair-review  perfs-unreal")).toBe("perfs-unreal");
  });

  it("ne l'ouvre pas après le nom, sans espace, ni pour une autre commande", () => {
    expect(reviewerQuery("/pair-review securite ")).toBeNull();
    expect(reviewerQuery("/pair-review")).toBeNull();
    expect(reviewerQuery("/pair-reviewx")).toBeNull();
    expect(reviewerQuery("relance /pair-review ")).toBeNull();
  });

  it("ne regarde que ce qui précède le curseur", () => {
    expect(reviewerQuery("/pair-review se suite", 15)).toBe("se");
  });

  it("`/pair-reviewx` reste dans le menu `/` normal", () => {
    expect(slashQuery("/pair-reviewx")).toBe("pair-reviewx");
    expect(slashQuery("/pair-review se")).toBeNull();
  });
});

describe("applyReviewerPick", () => {
  it("complète le nom, curseur à la fin, sans rien envoyer", () => {
    expect(applyReviewerPick("/pair-review se", 15, "securite")).toEqual({ text: "/pair-review securite ", caret: 22 });
    expect(reviewerQuery("/pair-review securite ")).toBeNull();
    expect(parsePairReview("/pair-review securite ")).toEqual({ agent: "securite" });
  });

  it("« Par défaut » laisse `/pair-review` seul", () => {
    expect(applyReviewerPick("/pair-review ", 13, null)).toEqual({ text: "/pair-review", caret: 12 });
    expect(applyReviewerPick("/pair-review se", 15, null)).toEqual({ text: "/pair-review", caret: 12 });
    expect(parsePairReview("/pair-review")).toEqual({ agent: null });
  });
});

describe("reviewerMenuItems", () => {
  const agents = [
    agent("securite", { model: "opus" }),
    agent("perfs", { location: "personal" }),
    agent("serveur"),
    agent("cache", { location: "personal", masked: true }),
    agent("casse", { error: "invalidHeader" }),
  ];
  const labels = (items: ReturnType<typeof reviewerMenuItems>) =>
    items.map((i) => (i.kind === "agent" ? i.agent.name : i.kind === "manage" ? (i.create ? "create" : "manage") : "default"));

  it("« Par défaut » en tête, reviewers utilisables, « Gérer » à la fin", () => {
    expect(labels(reviewerMenuItems(agents, ""))).toEqual(["default", "perfs", "securite", "serveur", "manage"]);
  });

  it("filtre comme le menu `/`, sans « Par défaut » pendant la frappe", () => {
    expect(labels(reviewerMenuItems(agents, "se"))).toEqual(["securite", "serveur", "manage"]);
    expect(labels(reviewerMenuItems(agents, "zzz"))).toEqual(["manage"]);
  });

  it("sans reviewer spécialisé : « Par défaut » et « Créer un reviewer… »", () => {
    expect(labels(reviewerMenuItems([], ""))).toEqual(["default", "create"]);
    expect(labels(reviewerMenuItems([agent("x", { masked: true })], ""))).toEqual(["default", "create"]);
  });
});

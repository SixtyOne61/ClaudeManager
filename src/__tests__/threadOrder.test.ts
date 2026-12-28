import { describe, expect, it } from "vitest";
import type { ReviewThread } from "../api";
import { sortThreads, stepThread } from "../modules/review/threadOrder";

const thread = (id: string, severity: ReviewThread["severity"], file = "a.ts", lines: ReviewThread["lines"] = [1, 1], status: ReviewThread["status"] = "open"): ReviewThread => ({
  id,
  file,
  lines,
  severity,
  status,
  resolutionProposed: false,
  messages: [{ speaker: severity ? "reviewer" : "user", text: "Texte", at: 0 }],
  pendingForAuthor: false,
  pendingForReviewer: false,
});
const ids = (threads: ReviewThread[]) => threads.map((th) => th.id);

describe("sortThreads", () => {
  it("range bloquants, suggestions, fils de l'utilisateur, puis détails", () => {
    const list = [thread("r1", "nit"), thread("c1", null), thread("r2", "suggestion"), thread("r3", "blocking")];
    expect(ids(sortThreads(list, ["a.ts"]))).toEqual(["r3", "r2", "c1", "r1"]);
    expect(ids(list)).toEqual(["r1", "c1", "r2", "r3"]);
  });

  it("à gravité égale, suit les fichiers affichés puis les lignes, comme des nombres", () => {
    const list = [thread("r1", "nit", "a.ts", [10, 10]), thread("r2", "nit", "a.ts", [9, 12]), thread("r3", "nit", "a.ts", [9, 9]), thread("r4", "nit", "z.ts", [50, 50])];
    expect(ids(sortThreads(list, ["z.ts", "a.ts"]))).toEqual(["r4", "r3", "r2", "r1"]);
  });

  it("met un fil sur le fichier entier avant ceux de ses lignes", () => {
    const list = [thread("r1", "nit", "a.ts", [1, 1]), thread("r2", "nit", "a.ts", null), thread("r3", "nit", "b.ts", null)];
    expect(ids(sortThreads(list, ["a.ts", "b.ts"]))).toEqual(["r2", "r1", "r3"]);
  });

  it("met un fil hors du diff en tête de sa gravité", () => {
    const list = [thread("r1", "nit"), thread("r2", "nit", "sorti.ts"), thread("r3", "blocking"), thread("r4", "nit", "autre.ts"), thread("r5", "nit", "sorti.ts", null)];
    expect(ids(sortThreads(list, ["a.ts"]))).toEqual(["r3", "r5", "r2", "r4", "r1"]);
  });
});

describe("stepThread", () => {
  const list = [thread("r1", "blocking"), thread("r2", "suggestion"), thread("r3", "nit")];
  const close = (id: string, status: ReviewThread["status"]) => list.map((th) => (th.id === id ? { ...th, status } : th));

  it("part du bout de la liste sans fil courant, ou s'il n'existe plus", () => {
    expect(stepThread(list, null, 1)).toBe("r1");
    expect(stepThread(list, null, -1)).toBe("r3");
    expect(stepThread(list, "disparu", 1)).toBe("r1");
  });

  it("avance, recule, et s'arrête aux extrémités", () => {
    expect(stepThread(list, "r1", 1)).toBe("r2");
    expect(stepThread(list, "r3", -1)).toBe("r2");
    expect(stepThread(list, "r3", 1)).toBeNull();
    expect(stepThread(list, "r1", -1)).toBeNull();
  });

  it("saute les fils résolus et obsolètes", () => {
    expect(stepThread(close("r2", "resolved"), "r1", 1)).toBe("r3");
    expect(stepThread(close("r2", "obsolete"), "r3", -1)).toBe("r1");
    expect(stepThread(close("r1", "resolved"), null, 1)).toBe("r2");
  });

  it("repart de la place du fil courant, même résolu entre-temps", () => {
    expect(stepThread(close("r2", "resolved"), "r2", 1)).toBe("r3");
    expect(stepThread(close("r2", "resolved"), "r2", -1)).toBe("r1");
  });

  it("sans fil ouvert, ne mène nulle part", () => {
    expect(stepThread([], null, 1)).toBeNull();
    expect(stepThread([thread("r1", "nit", "a.ts", [1, 1], "resolved")], null, 1)).toBeNull();
  });
});

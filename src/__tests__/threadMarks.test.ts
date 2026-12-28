import { describe, expect, it } from "vitest";
import type { ReviewThread } from "../api";
import { placeThread } from "../changeThreads";
import { parseUnified } from "../diff";
import { lineMarks } from "../modules/review/threadMarks";

const thread = (severity: ReviewThread["severity"], lines: ReviewThread["lines"], over: Partial<ReviewThread> = {}): ReviewThread => ({
  id: "r1",
  file: "a.ts",
  lines,
  severity,
  status: "open",
  resolutionProposed: false,
  messages: [],
  pendingForAuthor: false,
  pendingForReviewer: false,
  ...over,
});
const marks = (threads: ReviewThread[], lines = [1, 2, 3, 4, 20, 21]) => [...lineMarks(threads, lines, (th) => th.lines)].sort((a, b) => a[0] - b[0]);

describe("lineMarks", () => {
  it("marque les lignes affichées de la plage, même si sa fin ne l'est pas", () => {
    expect(marks([thread("nit", [3, 10])])).toEqual([[3, "nit"], [4, "nit"]]);
    expect(marks([thread(null, [4, 20])])).toEqual([[4, "user"], [20, "user"]]);
  });

  it("recouvrement : bloquant, suggestion, utilisateur, puis détail, quel que soit l'ordre des fils", () => {
    const list = [thread("nit", [1, 4]), thread(null, [1, 3]), thread("suggestion", [1, 2]), thread("blocking", [1, 1])];
    const expected = [[1, "blocking"], [2, "suggestion"], [3, "user"], [4, "nit"]];
    expect(marks(list)).toEqual(expected);
    expect(marks([...list].reverse())).toEqual(expected);
  });

  it("rien pour un fil résolu, obsolète ou sur le fichier entier", () => {
    expect(marks([thread("blocking", [1, 2], { status: "resolved" }), thread("blocking", [1, 2], { status: "obsolete" }), thread("blocking", null)])).toEqual([]);
  });

  it("dans un tour, suit le code du fil et non ses lignes actuelles", () => {
    const rows = parseUnified("@@ -1,3 +1,4 @@\n un\n-deux\n+DEUX\n+x\n trois\n");
    const inTurn = (th: ReviewThread) => [...lineMarks([th], [1, 2, 3, 4], (t) => placeThread(t, rows, false)).keys()];
    expect(inTurn(thread(null, [3, 4], { anchor: ["DEUX", "x"] }))).toEqual([2, 3]);
    expect(inTurn(thread(null, [3, 4], { anchor: ["absent", "x"] }))).toEqual([]);
  });
});

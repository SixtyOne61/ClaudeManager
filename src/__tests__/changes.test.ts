import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChangeBlock, ChangedFile, Changes, ChangesTurn } from "../api";
import { byOrigin, changedTurns, nextUnread, placeReasons, placeTurns, readState, sameDiffs, turnLabel, turnLineText } from "../changes";
import { groupEntries, type ConversationEntry } from "../conversation";
import { parseUnified } from "../diff";
import { setLanguage } from "../i18n";
import { EN } from "../i18n/en";

const now = new Date(2026, 11, 26, 18, 0);
const turn = (x: Partial<ChangesTurn>): ChangesTurn => ({
  id: 1,
  startedAt: new Date(2026, 11, 26, 14, 32).getTime(),
  endedAt: null,
  prompt: "Corrige le menu",
  stats: { files: 2, added: 12, removed: 3, uncertain: 0 },
  error: null,
  replyLines: null,
  ...x,
});

describe("turnLabel", () => {
  beforeEach(() => setLanguage("fr"));
  afterEach(() => setLanguage("fr"));

  it("donne l'heure, la demande et les totaux", () => {
    expect(turnLabel(turn({}), false, now)).toBe("14:32 — Corrige le menu (2 fichiers · +12 −3)");
    expect(turnLabel(turn({ stats: { files: 1, added: 1, removed: 0, uncertain: 0 } }), true, now)).toBe("14:32 — Corrige le menu (en cours, 1 fichier · +1 −0)");
    expect(turnLabel(turn({ stats: { files: 0, added: 0, removed: 0, uncertain: 0 } }), false, now)).toBe("14:32 — Corrige le menu (aucun changement)");
  });

  it("ajoute la date d'un autre jour, et coupe une longue demande", () => {
    const label = turnLabel(turn({ startedAt: new Date(2026, 11, 24, 9, 5).getTime(), prompt: "a".repeat(200) }), false, now);
    expect(label).toMatch(/^24\/12\/2026 09:05 — a{70}… \(/);
  });

  it("dit quand la demande ou les changements sont inconnus", () => {
    expect(turnLabel(turn({ prompt: null, stats: null, error: "x" }), false, now)).toBe("14:32 — sans message (changements inconnus)");
  });

  it("suit la langue", () => {
    setLanguage("en", EN);
    expect(turnLabel(turn({ stats: { files: 1, added: 0, removed: 4, uncertain: 0 } }), false, now)).toMatch(/— Corrige le menu \(1 file · \+0 −4\)$/);
  });
});

it("byOrigin garde tous les fichiers et leur ordre", () => {
  const f = (path: string, origin: ChangedFile["origin"]): ChangedFile => ({ path, origin, status: "modified", binary: false, wsOnly: false, externalDiff: false, fingerprint: null, read: null, folded: null });
  const { tools, uncertain } = byOrigin([f("a", "tools"), f("b", "uncertain"), f("c", "tools"), f("d", "uncertain")]);
  expect(tools.map((x) => x.path)).toEqual(["a", "c"]);
  expect(uncertain.map((x) => x.path)).toEqual(["b", "d"]);
});

describe("fichiers lus", () => {
  it("lu, modifié depuis, ou pas lu", () => {
    expect(readState({ fingerprint: "a", read: "a" })).toBe("read");
    expect(readState({ fingerprint: "b", read: "a" })).toBe("stale");
    expect(readState({ fingerprint: "a", read: null })).toBe("unread");
    expect(readState({ fingerprint: null, read: null })).toBe("unread");
  });

  it("le choix fait dans la fenêtre l'emporte, jusqu'au prochain changement du diff", () => {
    expect(readState({ fingerprint: "a", read: null }, "a")).toBe("read");
    expect(readState({ fingerprint: "a", read: "a" }, null)).toBe("unread");
    expect(readState({ fingerprint: "b", read: null }, "a")).toBe("stale");
  });

  it("passe au suivant pas encore lu", () => {
    const files = ["a", "b", "c"].map((path) => ({ path }));
    const next = (path: string, read: string[]) => nextUnread(files, path, (f) => read.includes(f.path))?.path;
    expect(next("a", [])).toBe("b");
    expect(next("a", ["b"])).toBe("c");
    expect(next("c", [])).toBeUndefined();
  });
});

describe("raisons", () => {
  const block = (old: ChangeBlock["old"], added: ChangeBlock["new"]): ChangeBlock => ({ old, new: added, reasons: [] });
  const placed = (diff: string, blocks: ChangeBlock[]) => {
    const rows = parseUnified(diff);
    return [...placeReasons(rows, blocks)].map(([row, b]) => [row.text, blocks.indexOf(b)]);
  };
  const [first, last] = [block([2, 2], [2, 2]), block([9, 9], null)];

  it("dans l'en-tête du bloc", () => {
    const diff = "@@ -1,3 +1,3 @@\n a\n-b\n+B\n c\n@@ -8,2 +8,1 @@\n h\n-i\n";
    expect(placed(diff, [first, last])).toEqual([["@@ -1,3 +1,3 @@", 0], ["@@ -8,2 +8,1 @@", 1]]);
  });

  it("au-dessus du changement dans un fichier entier", () => {
    const diff = "@@ -1,9 +1,8 @@\n a\n-b\n+B\n c\n d\n e\n f\n g\n h\n-i\n";
    expect(placed(diff, [first, last])).toEqual([["@@ -1,9 +1,8 @@", 0], ["i", 1]]);
  });

  it("pas de raison pour un bloc masqué", () => {
    expect(placed("@@ -8,2 +8,1 @@\n h\n-i\n", [first, last])).toEqual([["@@ -8,2 +8,1 @@", 1]]);
  });

  it("relues seulement si les changements ont bougé", () => {
    const changes = (diff: string, view?: string) => ({ root: "/r", gone: [], files: [{ path: "a", diff, view }] }) as unknown as Changes;
    expect(sameDiffs(changes("x"), changes("x", "y"))).toBe(true);
    expect(sameDiffs(changes("x"), changes("z"))).toBe(false);
    expect(sameDiffs(null, changes("x"))).toBe(false);
    expect(sameDiffs(null, null)).toBe(true);
  });
});

describe("turnLineText", () => {
  afterEach(() => setLanguage("fr"));
  const stats = (files: number, uncertain = 0) => ({ files, added: 12, removed: 3, uncertain });

  it("accorde en français", () => {
    expect(turnLineText(stats(1))).toBe("1 fichier modifié · +12 −3");
    expect(turnLineText(stats(5, 4))).toBe("5 fichiers modifiés · +12 −3");
    expect(turnLineText(stats(1, 1))).toBe("1 fichier modifié, d'origine incertaine · +12 −3");
    expect(turnLineText(stats(2, 2))).toBe("2 fichiers modifiés, d'origine incertaine · +12 −3");
  });

  it("accorde en anglais", () => {
    setLanguage("en", EN);
    expect(turnLineText(stats(1))).toBe("1 file changed · +12 −3");
    expect(turnLineText(stats(5))).toBe("5 files changed · +12 −3");
    expect(turnLineText(stats(1, 1))).toBe("1 file changed, of uncertain origin · +12 −3");
    expect(turnLineText(stats(2, 2))).toBe("2 files changed, of uncertain origin · +12 −3");
  });
});

describe("lignes de fin de tour", () => {
  const done = (id: number, replyLines: [number, number] | null, more: Partial<ChangesTurn> = {}) => turn({ id, endedAt: 1, replyLines, ...more });

  it("rien sans changement, sans réponse, sans photo ni pendant le tour", () => {
    const none = done(2, [1, 2], { stats: { files: 0, added: 0, removed: 0, uncertain: 0 } });
    const list = [done(1, [1, 2]), none, done(3, null), done(4, [3, 4], { stats: null }), done(5, [5, 6], { endedAt: null })];
    expect(changedTurns(list, true).map((x) => x.id)).toEqual([1]);
    // Tour fini, photo de fin pas encore prise ou ratée.
    expect(changedTurns(list, false).map((x) => x.id)).toEqual([1, 5]);
  });

  const user = (line: number): ConversationEntry => ({ kind: "user", line, uuid: null, text: "x", command: false });
  const text = (line: number): ConversationEntry => ({ kind: "assistant", line, uuid: null, text: "x" });
  const tool = (line: number): ConversationEntry => ({ kind: "tool", line, uuid: null, id: `t${line}`, name: "Bash", title: "", detail: null, path: null, diff: null, diffTruncated: false });
  const places = (entries: ConversationEntry[], turns: ChangesTurn[]) =>
    [...placeTurns(groupEntries(entries), turns)].map(([block, list]) => [block, list.map((x) => [x.item, x.turn.id])]);

  it("après le dernier élément de la réponse, même coupée par un message", () => {
    const entries = [user(1), text(2), tool(3), user(4), tool(5), text(6), user(7), text(8)];
    expect(places(entries, [done(1, [2, 6]), done(2, [8, 8])])).toEqual([[3, [[1, 1]]], [5, [[0, 2]]]]);
  });

  it("au milieu d'un bloc quand le tour suivant s'est ouvert sans message", () => {
    expect(places([user(1), text(2), text(3), tool(4), text(5)], [done(1, [2, 2]), done(2, [3, 5])])).toEqual([[1, [[0, 1], [3, 2]]]]);
  });

  it("ignore une réponse pas affichée (début d'un gros fichier)", () => {
    expect(places([user(20), text(21)], [done(1, [2, 6]), done(2, [21, 22]), done(3, [30, 31])])).toEqual([[1, [[0, 2]]]]);
  });
});

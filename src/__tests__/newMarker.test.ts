import { describe, expect, it } from "vitest";
import { groupEntries, type ConversationEntry } from "../conversation";
import { firstNewLine, lastLine, markerPosition } from "../newMarker";

const user = (line: number): ConversationEntry => ({ kind: "user", line, uuid: `u${line}`, text: "question", command: false });
const text = (line: number): ConversationEntry => ({ kind: "assistant", line, uuid: `a${line}`, text: "réponse" });
const tool = (line: number): ConversationEntry => ({
  kind: "tool",
  line,
  uuid: `t${line}`,
  id: `t${line}`,
  name: "Bash",
  title: "ls",
  detail: null,
  path: null,
  diff: null,
  diffTruncated: false,
});
const result = (line: number, of: number): ConversationEntry => ({ kind: "toolResult", line, toolUseId: `t${of}`, text: "ok", isError: false, truncated: false, size: 0, offset: 0, partial: false });

describe("firstNewLine", () => {
  it("donne la première ligne après celle vue", () => {
    const e = [user(1), text(2), user(3), text(4)];
    expect(firstNewLine(e, 2)).toBe(3);
    expect(firstNewLine(e, 4)).toBeNull();
    expect(lastLine(e)).toBe(4);
  });

  it("ignore le résultat tardif d'une action déjà vue", () => {
    const e = [user(1), tool(2), result(3, 2)];
    expect(firstNewLine(e, 2)).toBeNull();
    expect(firstNewLine([...e, text(4)], 2)).toBe(4);
  });
});

describe("markerPosition", () => {
  it("se place avant le premier bloc nouveau", () => {
    const blocks = groupEntries([user(1), text(2), user(3), text(4)]);
    expect(markerPosition(blocks, 3)).toEqual({ block: 2, item: null });
  });

  it("se place dans le tour de Claude resté en cours", () => {
    // Parti pendant que Claude travaillait : la suite de sa réponse est nouvelle.
    const blocks = groupEntries([user(1), text(2), tool(3), result(4, 3), text(5), tool(6)]);
    expect(markerPosition(blocks, 5)).toEqual({ block: 1, item: 2 });
  });

  it("marque le groupe d'actions qui s'est seulement allongé", () => {
    const blocks = groupEntries([user(1), text(2), tool(3), tool(4)]);
    expect(markerPosition(blocks, 4)).toEqual({ block: 1, item: 1 });
  });

  it("au début d'un tour, se place avant le tour entier", () => {
    const blocks = groupEntries([user(1), tool(2), text(3)]);
    expect(markerPosition(blocks, 2)).toEqual({ block: 1, item: null });
  });

  it("rien après la ligne : pas de position", () => {
    expect(markerPosition(groupEntries([user(1), text(2)]), 3)).toBeNull();
  });
});

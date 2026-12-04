import { describe, expect, it } from "vitest";
import { groupEntries, regroup, type ConversationBlock, type ConversationEntry, type Grouping, type ToolResultEntry } from "../conversation";

// Éléments fictifs : une ligne par élément, identifiants d'appel `t<ligne>`.
let line = 0;
const user = (text = "question"): ConversationEntry => ({ kind: "user", line: ++line, uuid: `u${line}`, text, command: false });
const text = (t = "réponse"): ConversationEntry => ({ kind: "assistant", line: ++line, uuid: `a${line}`, text: t });
const notice = (): ConversationEntry => ({ kind: "notice", line: ++line, uuid: null, text: "Interrompu" });
const tool = (id: string): ConversationEntry => ({
  kind: "tool",
  line: ++line,
  uuid: `t${line}`,
  id,
  name: "Bash",
  title: "ls",
  detail: null,
  path: null,
  diff: null,
  diffTruncated: false,
});
const result = (id: string, isError = false): ConversationEntry => ({ kind: "toolResult", line: ++line, toolUseId: id, text: "ok", isError, truncated: false });
const message = (sent: boolean, id: string | null = null): ConversationEntry => ({
  kind: "message",
  line: ++line,
  uuid: `m${line}`,
  id,
  sent,
  peer: "autre-c0",
  peerName: null,
  summary: null,
  text: "bonjour",
  truncated: false,
  timestamp: null,
});

/** Conversation variée : tours, actions en cours, résultats en retard, messages, notices. */
function sample(): ConversationEntry[] {
  line = 0;
  return [
    notice(),
    user(),
    text(),
    tool("t1"),
    result("t1"),
    tool("t2"),
    tool("t3"), // deux actions parallèles, résultats ensuite
    result("t3", true),
    result("t2"),
    text("suite"),
    message(true, "s1"),
    tool("t4"),
    result("s1"),
    user("autre question"),
    message(false),
    text(),
    tool("t5"), // résultat arrivé après le message suivant de l'utilisateur
    user(),
    result("t5"),
    result("t9"), // résultat dont l'appel n'est pas encore lu
    text(),
    tool("t9"),
    result("t4"), // résultat d'un tour déjà fermé
  ];
}

/** Regroupe en ajoutant les éléments par paquets de `step`, comme les lectures successives. */
function byChunks(entries: ConversationEntry[], step: number): Grouping {
  let g: Grouping | null = null;
  for (let n = 0; n <= entries.length; n += step) g = regroup(g, entries.slice(0, n));
  return regroup(g, entries.slice());
}

/**
 * Regroupement complet d'avant le regroupement incrémental (référence) : résultats indexés
 * d'abord, puis un seul passage.
 */
function reference(entries: ConversationEntry[]): ConversationBlock[] {
  const results = new Map<string, ToolResultEntry>();
  for (const e of entries) if (e.kind === "toolResult") results.set(e.toolUseId, e);
  const blocks: ConversationBlock[] = [];
  let turn: Extract<ConversationBlock, { kind: "claude" }> | null = null;
  entries.forEach((e, i) => {
    const key = `${e.line}:${i}`;
    if (e.kind === "user" || e.kind === "notice") {
      turn = null;
      blocks.push(e.kind === "user" ? { kind: "user", key, entry: e } : { kind: "notice", key, entry: e });
    } else if (e.kind === "message" && !e.sent) {
      turn = null;
      blocks.push({ kind: "message", key, entry: e });
    } else if (e.kind !== "toolResult") {
      if (!turn) blocks.push((turn = { kind: "claude", key, items: [] }));
      const last = turn.items[turn.items.length - 1];
      if (e.kind === "message") turn.items.push({ kind: "message", key, entry: e, result: e.id ? results.get(e.id) : undefined });
      else if (e.kind === "assistant") turn.items.push({ kind: "text", key, entry: e });
      else if (last?.kind === "actions") last.actions.push({ tool: e, result: results.get(e.id) });
      else turn.items.push({ kind: "actions", key, actions: [{ tool: e, result: results.get(e.id) }] });
    }
  });
  return blocks;
}

describe("regroup", () => {
  it("donne le même résultat que le regroupement complet, quel que soit le découpage", () => {
    const entries = sample();
    const full = groupEntries(entries);
    expect(full).toEqual(reference(entries));
    for (const step of [1, 2, 3, 5, 7, entries.length]) expect(byChunks(entries, step).blocks).toEqual(full);
  });

  it("rattache les résultats et regroupe les actions consécutives", () => {
    const blocks = groupEntries(sample());
    const turn = blocks[2] as Extract<ConversationBlock, { kind: "claude" }>;
    expect(blocks.map((b) => b.kind)).toEqual(["notice", "user", "claude", "user", "message", "claude", "user", "claude"]);
    expect(turn.items.map((i) => i.kind)).toEqual(["text", "actions", "text", "message", "actions"]);
    const actions = turn.items[1].kind === "actions" ? turn.items[1].actions : [];
    expect(actions.map((a) => [a.tool.id, a.result?.isError])).toEqual([
      ["t1", false],
      ["t2", false],
      ["t3", true],
    ]);
    expect(turn.items[3].kind === "message" && turn.items[3].result?.toolUseId).toBe("s1");
    // t4 : résultat lu bien après la fin du tour ; t9 : résultat lu avant son appel.
    expect(turn.items[4].kind === "actions" && turn.items[4].actions[0].result?.toolUseId).toBe("t4");
    const last = blocks[7] as Extract<ConversationBlock, { kind: "claude" }>;
    expect(last.items[1].kind === "actions" && last.items[1].actions[0].result?.toolUseId).toBe("t9");
  });

  it("garde l'identité des blocs que la suite ne touche pas", () => {
    line = 0;
    const first = [user(), text(), tool("a"), result("a"), user(), text(), tool("b")];
    const g1 = regroup(null, first);
    // Suite : le tour en cours continue.
    const g2 = regroup(g1, [...first, result("b"), text("fin")]);
    expect(g2.blocks).toHaveLength(4);
    // Bulles et tour terminé : mêmes objets ; tour en cours : recréé.
    for (let i = 0; i < 3; i++) expect(g2.blocks[i]).toBe(g1.blocks[i]);
    expect(g2.blocks[3]).not.toBe(g1.blocks[3]);
    // Le texte du tour en cours, inchangé, garde son objet ; le groupe d'actions est recréé.
    const t1 = g1.blocks[3] as Extract<ConversationBlock, { kind: "claude" }>;
    const t2 = g2.blocks[3] as Extract<ConversationBlock, { kind: "claude" }>;
    expect(t2.items[0]).toBe(t1.items[0]);
    expect(t2.items[1]).not.toBe(t1.items[1]);
    expect(t2.items).toHaveLength(3);
    // L'ancien regroupement n'a pas été modifié.
    expect(t1.items).toHaveLength(2);
    expect(t1.items[1].kind === "actions" && t1.items[1].actions[0].result).toBeUndefined();
  });

  it("ne recrée que le bloc d'une action qui reçoit son résultat en retard", () => {
    line = 0;
    const first = [user(), text(), tool("lent"), user(), text()];
    const g1 = regroup(null, first);
    const g2 = regroup(g1, [...first, result("lent")]);
    expect(g2.blocks[0]).toBe(g1.blocks[0]);
    expect(g2.blocks[1]).not.toBe(g1.blocks[1]);
    expect(g2.blocks[2]).toBe(g1.blocks[2]);
    expect(g2.blocks[3]).toBe(g1.blocks[3]);
    const turn = g2.blocks[1] as Extract<ConversationBlock, { kind: "claude" }>;
    expect(turn.items[0]).toBe((g1.blocks[1] as Extract<ConversationBlock, { kind: "claude" }>).items[0]);
    expect(turn.items[1].kind === "actions" && turn.items[1].actions[0].result?.toolUseId).toBe("lent");
  });

  it("renvoie le même regroupement si rien n'a changé", () => {
    const entries = sample();
    const g = regroup(null, entries);
    expect(regroup(g, entries)).toBe(g);
    expect(regroup(g, entries.slice()).blocks).toBe(g.blocks);
  });

  it("recalcule tout après une relecture complète (reset)", () => {
    const g1 = regroup(null, sample());
    const reread = sample(); // mêmes contenus, nouveaux objets
    const g2 = regroup(g1, reread);
    expect(g2.blocks).toEqual(groupEntries(reread));
    expect(g2.blocks[0]).not.toBe(g1.blocks[0]);
    // Fichier raccourci : tout est recalculé aussi.
    const shorter = reread.slice(0, 5);
    expect(regroup(g2, shorter).blocks).toEqual(groupEntries(shorter));
  });

  it("regroupe une grosse conversation par petits ajouts sans tout refaire", () => {
    line = 0;
    const entries: ConversationEntry[] = [];
    for (let i = 0; i < 600; i++) entries.push(user(), text(), tool(`g${i}`), result(`g${i}`), text());
    let g = regroup(null, entries);
    const before = g.blocks;
    const more = [...entries, user(), text(), tool("z")];
    g = regroup(g, more);
    expect(g.blocks.length).toBe(before.length + 2);
    expect(g.blocks.slice(0, before.length).every((b, i) => b === before[i])).toBe(true);
    expect(g.blocks).toEqual(groupEntries(more));
    expect((g.results.get("g599") as ToolResultEntry).toolUseId).toBe("g599");
  });
});

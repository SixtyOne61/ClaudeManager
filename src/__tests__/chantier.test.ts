import { describe, expect, it } from "vitest";
import type { Lot, Ticket, TicketGroup } from "../api";
import { groupOpenByDefault, lotProgress, lotState, sortLots, ticketGroups, ticketNumber } from "../modules/chantier/board";

const ticket = (number: number, group: TicketGroup): Ticket => ({
  number,
  title: `T${number}`,
  path: `.scratch/x/issues/${number}.md`,
  status: null,
  unknownStatus: false,
  group,
  blockedBy: [],
  blocked: false,
});
const lot = (dir: string, groups: TicketGroup[]): Lot => ({
  dir,
  kind: "feature",
  title: dir,
  spec: null,
  tickets: groups.map((g, i) => ticket(i + 1, g)),
});

describe("lotProgress", () => {
  it("compte les faits sur le total, wontfix exclus", () => {
    expect(lotProgress(lot("a", ["done", "done", "todo", "wontfix", "inProgress"]))).toEqual({ done: 2, total: 4 });
    expect(lotProgress(lot("a", []))).toEqual({ done: 0, total: 0 });
    expect(lotProgress(lot("a", ["wontfix"]))).toEqual({ done: 0, total: 0 });
  });
});

describe("lotState", () => {
  it("en cours, non terminé, terminé, spec seule", () => {
    expect(lotState(lot("a", ["done", "inProgress"]))).toBe("active");
    expect(lotState(lot("a", ["done", "todo"]))).toBe("open");
    expect(lotState(lot("a", ["done", "wontfix"]))).toBe("finished");
    expect(lotState(lot("a", ["wontfix"]))).toBe("finished");
    expect(lotState(lot("a", []))).toBe("spec");
  });
});

describe("sortLots", () => {
  it("lots en cours, puis non terminés, puis terminés, puis specs seules ; alphabétique dans chaque groupe", () => {
    const lots = [
      lot("zeta", ["done"]),
      lot("Beta", ["todo"]),
      lot("alpha", ["done"]),
      lot("gamma", ["inProgress"]),
      lot("delta", []),
      lot("Abc", ["todo", "inProgress"]),
    ];
    expect(sortLots(lots).map((l) => l.dir)).toEqual(["Abc", "gamma", "Beta", "alpha", "zeta", "delta"]);
    expect(lots[0].dir).toBe("zeta"); // pas de modification de la liste reçue
  });
});

describe("ticketGroups", () => {
  it("trois groupes triés par numéro, wontfix avec les faits", () => {
    const l = lot("a", ["todo", "done", "wontfix", "inProgress", "todo"]);
    l.tickets.reverse();
    const g = ticketGroups(l);
    expect(g.todo.map((t) => t.number)).toEqual([1, 5]);
    expect(g.inProgress.map((t) => t.number)).toEqual([4]);
    expect(g.done.map((t) => t.number)).toEqual([2, 3]);
  });
});

describe("groupOpenByDefault", () => {
  it("« Fait » replié sauf dans un lot terminé ; les autres groupes dépliés", () => {
    const open = lot("a", ["done", "todo"]);
    expect(groupOpenByDefault(open, "done")).toBe(false);
    expect(groupOpenByDefault(open, "todo")).toBe(true);
    expect(groupOpenByDefault(open, "inProgress")).toBe(true);
    expect(groupOpenByDefault(lot("a", ["done", "inProgress"]), "done")).toBe(false);
    expect(groupOpenByDefault(lot("a", ["done", "wontfix"]), "done")).toBe(true);
  });
});

it("ticketNumber : deux chiffres", () => {
  expect(ticketNumber(2)).toBe("02");
  expect(ticketNumber(12)).toBe("12");
  expect(ticketNumber(123)).toBe("123");
});

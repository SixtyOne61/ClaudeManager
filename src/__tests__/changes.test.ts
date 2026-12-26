import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChangedFile, ChangesTurn } from "../api";
import { byOrigin, turnLabel } from "../changes";
import { setLanguage } from "../i18n";
import { EN } from "../i18n/en";

const now = new Date(2026, 11, 26, 18, 0);
const turn = (x: Partial<ChangesTurn>): ChangesTurn => ({
  id: 1,
  startedAt: new Date(2026, 11, 26, 14, 32).getTime(),
  endedAt: null,
  prompt: "Corrige le menu",
  stats: { files: 2, added: 12, removed: 3 },
  error: null,
  ...x,
});

describe("turnLabel", () => {
  beforeEach(() => setLanguage("fr"));
  afterEach(() => setLanguage("fr"));

  it("donne l'heure, la demande et les totaux", () => {
    expect(turnLabel(turn({}), false, now)).toBe("14:32 — Corrige le menu (2 fichiers · +12 −3)");
    expect(turnLabel(turn({ stats: { files: 1, added: 1, removed: 0 } }), true, now)).toBe("14:32 — Corrige le menu (en cours, 1 fichier · +1 −0)");
    expect(turnLabel(turn({ stats: { files: 0, added: 0, removed: 0 } }), false, now)).toBe("14:32 — Corrige le menu (aucun changement)");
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
    expect(turnLabel(turn({ stats: { files: 1, added: 0, removed: 4 } }), false, now)).toMatch(/— Corrige le menu \(1 file · \+0 −4\)$/);
  });
});

it("byOrigin garde tous les fichiers et leur ordre", () => {
  const f = (path: string, origin: ChangedFile["origin"]): ChangedFile => ({ path, origin, status: "modified", binary: false, wsOnly: false, externalDiff: false });
  const { tools, uncertain } = byOrigin([f("a", "tools"), f("b", "uncertain"), f("c", "tools"), f("d", "uncertain")]);
  expect(tools.map((x) => x.path)).toEqual(["a", "c"]);
  expect(uncertain.map((x) => x.path)).toEqual(["b", "d"]);
});

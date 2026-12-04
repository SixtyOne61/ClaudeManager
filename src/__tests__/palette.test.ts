import { describe, expect, it } from "vitest";
import { commandScore, fuzzyScore, normalize, rankCommands } from "../palette";

const cmd = (label: string, hint?: string) => ({ label, hint });
const labels = (l: { label: string }[]) => l.map((c) => c.label);

describe("fuzzyScore", () => {
  it("trouve les lettres dans l'ordre, pas dans le désordre", () => {
    expect(fuzzyScore("reg", "réglages")).toBeNull(); // accents : normaliser avant
    expect(fuzzyScore("reg", normalize("Réglages"))).not.toBeNull();
    expect(fuzzyScore("lgr", "reglages")).toBeNull();
    expect(fuzzyScore("", "abc")).toBe(0);
  });

  it("préfère les lettres consécutives et les débuts de mot", () => {
    expect(fuzzyScore("arch", "archives")!).toBeGreaterThan(fuzzyScore("arch", "a rich box")!);
    expect(fuzzyScore("nc", "nouvelle conversation")!).toBeGreaterThan(fuzzyScore("nc", "annonce")!);
  });

  it("garde la meilleure position de départ", () => {
    // Le « e » de « le » mène à une correspondance éparse ; celui d'« export » est retenu.
    expect(fuzzyScore("exp", "le texte export")).toBe(fuzzyScore("exp", "export")! - 2);
  });
});

describe("rankCommands", () => {
  const list = [
    cmd("Nouvelle conversation", "Projet A"),
    cmd("Rechercher partout", "Ctrl+Maj+F"),
    cmd("Réglages"),
    cmd("Archives"),
    cmd("Refonte du parseur", "ClaudeManager"),
    cmd("ClaudeManager"),
  ];

  it("recherche vide : liste reçue, dans l'ordre, coupée à la limite", () => {
    expect(labels(rankCommands(list, "  "))).toEqual(labels(list));
    expect(rankCommands(list, "", 2)).toHaveLength(2);
  });

  it("sans majuscules ni accents", () => {
    expect(labels(rankCommands(list, "REGL"))[0]).toBe("Réglages");
  });

  it("le libellé exact passe devant une correspondance éparse", () => {
    expect(labels(rankCommands(list, "arch"))[0]).toBe("Archives");
    expect(labels(rankCommands(list, "rech"))[0]).toBe("Rechercher partout");
  });

  it("cherche aussi dans l'indication, avec un poids moindre que le libellé", () => {
    const r = labels(rankCommands(list, "claudemanager"));
    expect(r[0]).toBe("ClaudeManager");
    expect(r).toContain("Refonte du parseur");
  });

  it("chaque mot doit correspondre, au libellé ou à l'indication", () => {
    expect(labels(rankCommands(list, "refonte claude"))).toEqual(["Refonte du parseur"]);
    expect(rankCommands(list, "zzz")).toEqual([]);
  });

  it("ordre reçu gardé à score égal", () => {
    const twins = [cmd("Alpha", "un"), cmd("Alpha", "deux")];
    expect(rankCommands(twins, "alpha").map((c) => c.hint)).toEqual(["un", "deux"]);
  });

  it("commandScore : null si un mot manque", () => {
    expect(commandScore("nouv xyz", cmd("Nouvelle conversation"))).toBeNull();
  });
});

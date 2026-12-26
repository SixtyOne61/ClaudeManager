import { describe, expect, it } from "vitest";
import { groupSkills, searchSkills, type SkillFile } from "../skillFiles";

const skill = (name: string, source: SkillFile["source"], description = ""): SkillFile => ({
  name, source, description, path: `/${source}/${name}`, folder: `/${source}`, plugin: null, command: false, userInvocable: true, maskedBy: null,
});
const names = (l: SkillFile[]) => l.map((s) => s.name);

describe("searchSkills", () => {
  const list = [skill("deployer", "project", "Déployer le site"), skill("revue", "user", "Relire le CSS")];

  it("cherche dans le nom et la description, sans accents ni majuscules", () => {
    expect(names(searchSkills(list, "REVUE"))).toEqual(["revue"]);
    expect(names(searchSkills(list, "Déploy"))).toEqual(["deployer"]);
    expect(names(searchSkills(list, "css relire"))).toEqual(["revue"]);
    expect(searchSkills(list, "site css")).toEqual([]);
  });

  it("garde tout sans recherche", () => {
    expect(searchSkills(list, "  ")).toEqual(list);
  });
});

describe("groupSkills", () => {
  it("range par origine, trie par nom et retire les groupes vides", () => {
    const groups = groupSkills([skill("p:x", "plugin"), skill("b", "user"), skill("a", "user")]);
    expect(groups.map((g) => [g.origin, names(g.skills)])).toEqual([["user", ["a", "b"]], ["plugin", ["p:x"]]]);
  });
});

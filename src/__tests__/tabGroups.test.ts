import { describe, expect, it } from "vitest";
import { groupTabs, moveGroup, removeTab, type TabGroup } from "../tabGroups";

const g = (key: string): TabGroup => ({ key, kind: "project", name: key, color: null });
const tab = (id: string, key: string) => ({ id, group: g(key) });
const ids = (ts: { id: string }[]) => ts.map((t) => t.id);

describe("groupTabs", () => {
  it("range les onglets par groupe, dans l'ordre du premier onglet de chaque groupe", () => {
    const tabs = [tab("1", "a"), tab("2", "b"), tab("3", "a")];
    expect(groupTabs(tabs).map((x) => [x.group.key, ids(x.tabs)])).toEqual([
      ["a", ["1", "3"]],
      ["b", ["2"]],
    ]);
  });
});

describe("moveGroup", () => {
  const tabs = [tab("1", "a"), tab("2", "b"), tab("3", "a"), tab("4", "c")];

  it("déplace un groupe vers la droite", () => {
    expect(ids(moveGroup(tabs, "a", "c"))).toEqual(["2", "4", "1", "3"]);
  });

  it("déplace un groupe vers la gauche", () => {
    expect(ids(moveGroup(tabs, "c", "a"))).toEqual(["4", "1", "3", "2"]);
  });

  it("laisse les onglets inchangés pour une clé inconnue ou identique", () => {
    expect(moveGroup(tabs, "a", "a")).toBe(tabs);
    expect(moveGroup(tabs, "x", "a")).toBe(tabs);
  });
});

describe("removeTab", () => {
  it("garde l'ordre des groupes quand on ferme le premier onglet d'un groupe", () => {
    const tabs = [tab("1", "a"), tab("2", "b"), tab("3", "a")];
    expect(ids(removeTab(tabs, (t) => t.id === "1"))).toEqual(["3", "2"]);
  });

  it("garde l'ordre de la liste quand les onglets ne sont pas regroupés", () => {
    const tabs: { id: string; group?: TabGroup }[] = [{ id: "1" }, { id: "2" }, { id: "3" }];
    expect(ids(removeTab(tabs, (t) => t.id === "2"))).toEqual(["1", "3"]);
  });
});

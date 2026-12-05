import { describe, expect, it } from "vitest";
import type { Config, Section, SessionInfo } from "../api";
import {
  DEFAULT_SECTION_ID,
  addSection,
  canNestSection,
  conversationColor,
  deleteSection,
  groupBySection,
  moveSection,
  nestSection,
  projectSections,
  putConversationAfter,
  putConversationInSection,
  sectionOf,
  sectionParents,
  setConversationColor,
  storedSectionId,
} from "../sections";

const P = "proj";
const sec = (id: string, patch: Partial<Section> = {}): Section => ({ id, name: id, color: null, conversationIds: [], collapsed: false, ...patch });
const cfgWith = (sections: Section[], other: Record<string, Section[]> = {}): Config =>
  ({
    projects: { [P]: { sections }, ...Object.fromEntries(Object.entries(other).map(([k, s]) => [k, { sections: s }])) },
    conversations: {},
  }) as unknown as Config;
const session = (id: string) => ({ id }) as SessionInfo;
const ids = (cfg: Config) => projectSections(cfg, P).map((s) => s.id);
const find = (cfg: Config, id: string) => projectSections(cfg, P).find((s) => s.id === id)!;

describe("projectSections", () => {
  it("ajoute la section par défaut en tête si absente", () => {
    expect(ids(cfgWith([sec("a")]))).toEqual([DEFAULT_SECTION_ID, "a"]);
    expect(ids(cfgWith([sec("a"), sec(DEFAULT_SECTION_ID)]))).toEqual(["a", DEFAULT_SECTION_ID]);
  });
  it("storedSectionId : null pour la section par défaut", () => {
    expect(storedSectionId(DEFAULT_SECTION_ID)).toBeNull();
    expect(storedSectionId(null)).toBeNull();
    expect(storedSectionId("a")).toBe("a");
  });
});

describe("sectionParents", () => {
  it("parent inconnu, section par défaut ou cycle → premier niveau", () => {
    const parents = sectionParents([
      sec(DEFAULT_SECTION_ID, { parentId: "a" }),
      sec("a"),
      sec("b", { parentId: "a" }),
      sec("c", { parentId: "zzz" }),
      sec("x", { parentId: "y" }),
      sec("y", { parentId: "x" }),
    ]);
    expect(parents.get(DEFAULT_SECTION_ID)).toBeNull();
    expect(parents.get("b")).toBe("a");
    expect(parents.get("c")).toBeNull();
    expect(parents.get("x")).toBeNull();
    expect(parents.get("y")).toBeNull();
  });
});

describe("addSection / deleteSection", () => {
  it("sous-section : la parente est dépliée", () => {
    const cfg = addSection(cfgWith([sec("a", { collapsed: true })]), P, "Nouvelle", "a");
    expect(projectSections(cfg, P).slice(-1)[0]).toMatchObject({ name: "Nouvelle", parentId: "a" });
    expect(find(cfg, "a").collapsed).toBe(false);
  });
  it("supprimer : conversations et sous-sections remontent dans la parente", () => {
    const cfg = cfgWith([sec("a", { conversationIds: ["c1"] }), sec("b", { parentId: "a", conversationIds: ["c2"] }), sec("c", { parentId: "b" })]);
    const next = deleteSection(cfg, P, "b");
    expect(ids(next)).toEqual([DEFAULT_SECTION_ID, "a", "c"]);
    expect(find(next, "a").conversationIds).toEqual(["c1", "c2"]);
    expect(find(next, "c").parentId).toBe("a");
  });
  it("supprimer au premier niveau : les conversations retournent dans la section par défaut", () => {
    const next = deleteSection(cfgWith([sec("a", { conversationIds: ["c1"] })]), P, "a");
    expect(sectionOf(next, P, "c1")).toBeNull();
  });
  it("la section par défaut ne se supprime pas", () => {
    const cfg = cfgWith([sec("a")]);
    expect(deleteSection(cfg, P, DEFAULT_SECTION_ID)).toBe(cfg);
  });
});

describe("déplacer et imbriquer", () => {
  it("moveSection : même niveau seulement", () => {
    const cfg = cfgWith([sec("a"), sec("b"), sec("c", { parentId: "a" })]);
    expect(ids(moveSection(cfg, P, "b", "a"))).toEqual([DEFAULT_SECTION_ID, "b", "a", "c"]);
    expect(moveSection(cfg, P, "b", "c")).toBe(cfg);
  });
  it("moveSection sur une ancêtre : la section en sort, juste après elle", () => {
    const next = moveSection(cfgWith([sec("a"), sec("b"), sec("c", { parentId: "a" })]), P, "c", "a");
    expect(ids(next)).toEqual([DEFAULT_SECTION_ID, "a", "c", "b"]);
    expect(find(next, "c").parentId).toBeNull();
  });
  it("canNestSection refuse la section par défaut, soi-même, une descendante et une ancêtre", () => {
    const list = projectSections(cfgWith([sec("a"), sec("b", { parentId: "a" }), sec("c")]), P);
    expect(canNestSection(list, DEFAULT_SECTION_ID, "a")).toBe(false);
    expect(canNestSection(list, "a", "a")).toBe(false);
    expect(canNestSection(list, "a", "b")).toBe(false);
    expect(canNestSection(list, "b", "a")).toBe(false);
    expect(canNestSection(list, "c", "b")).toBe(true);
    expect(canNestSection(list, "c", "inconnue")).toBe(false);
  });
  it("nestSection : à la fin, cible dépliée", () => {
    const next = nestSection(cfgWith([sec("a", { collapsed: true }), sec("c")]), P, "c", "a");
    expect(find(next, "c").parentId).toBe("a");
    expect(find(next, "a").collapsed).toBe(false);
  });
});

describe("putConversationInSection", () => {
  it("retire la conversation de toute autre section, même d'un autre projet", () => {
    const cfg = cfgWith([sec("a", { conversationIds: ["c1"] }), sec("b")], { autre: [sec("x", { conversationIds: ["c1"] })] });
    const next = putConversationInSection(cfg, P, "b", "c1");
    expect(sectionOf(next, P, "c1")!.id).toBe("b");
    expect(next.projects.autre.sections![0].conversationIds).toEqual([]);
  });
  it("section par défaut ou inconnue : rangée nulle part", () => {
    const cfg = cfgWith([sec("a", { conversationIds: ["c1"] })]);
    expect(sectionOf(putConversationInSection(cfg, P, null, "c1"), P, "c1")).toBeNull();
    expect(sectionOf(putConversationInSection(cfg, P, "zzz", "c1"), P, "c1")).toBeNull();
  });
});

describe("putConversationAfter", () => {
  it("range la copie dans la section de l'originale, juste après elle", () => {
    const cfg = cfgWith([sec("a", { conversationIds: ["c1", "orig", "c2"] })]);
    expect(find(putConversationAfter(cfg, P, "orig", "copy"), "a").conversationIds).toEqual(["c1", "orig", "copy", "c2"]);
  });
  it("originale dans la section par défaut : la copie n'est rangée nulle part", () => {
    const cfg = cfgWith([sec("a", { conversationIds: ["copy"] })]);
    expect(sectionOf(putConversationAfter(cfg, P, "orig", "copy"), P, "copy")).toBeNull();
  });
});

describe("groupBySection", () => {
  it("arbre, totaux, profondeur et repli", () => {
    const cfg = cfgWith([sec("a", { collapsed: true, conversationIds: ["c2"] }), sec("b", { parentId: "a", conversationIds: ["c3"] })]);
    const { roots, sections } = groupBySection(cfg, P, [session("c1"), session("c2"), session("c3")]);
    expect(roots.map((n) => n.section.id)).toEqual([DEFAULT_SECTION_ID, "a"]);
    expect(roots[0].sessions.map((s) => s.id)).toEqual(["c1"]);
    expect(roots[1].total).toBe(2);
    expect(sections.find((n) => n.section.id === "b")).toMatchObject({ depth: 1, parentId: "a", hidden: true });
  });
});

describe("couleur d'une conversation", () => {
  it("posée puis retirée, sans laisser d'entrée vide", () => {
    const colored = setConversationColor(cfgWith([]), "c1", "#f00");
    expect(conversationColor(colored, "c1")).toBe("#f00");
    const cleared = setConversationColor(colored, "c1", null);
    expect(conversationColor(cleared, "c1")).toBeNull();
    expect(cleared.conversations).toEqual({});
  });
});

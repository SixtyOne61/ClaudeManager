import { describe, expect, it } from "vitest";
import { initialView, shownSelection, viewReducer, type View } from "../view";

const focus = { projectKey: "p", sessionId: "s", archived: false, line: 3, uuid: null };
const owner = (projectKey: string, hubIds: string[] = []) => ({ projectKey, hubIds });

describe("viewReducer", () => {
  it("ouvrir la recherche quitte l'onglet et oublie le résultat repéré", () => {
    const v: View = { selection: { kind: "project", key: "p" }, searchOpen: false, focus, activeTab: "s" };
    expect(viewReducer(v, { type: "openSearch" })).toEqual({ ...v, searchOpen: true, focus: null, activeTab: null });
  });

  it("afficher un onglet ferme la recherche et sélectionne le projet de la conversation", () => {
    const v: View = { ...initialView, selection: { kind: "usage" }, searchOpen: true };
    expect(viewReducer(v, { type: "tab", id: "s", owner: owner("p") })).toEqual({ ...v, selection: { kind: "project", key: "p" }, searchOpen: false, activeTab: "s" });
  });

  it("garde le Chantier du projet, ou un hub dont la conversation est membre", () => {
    const board: View = { ...initialView, selection: { kind: "chantier", key: "p" } };
    expect(viewReducer(board, { type: "tab", id: "s", owner: owner("p") }).selection).toBe(board.selection);
    const hub: View = { ...initialView, selection: { kind: "hub", id: "h" } };
    expect(viewReducer(hub, { type: "tab", id: "s", owner: owner("p", ["h"]) }).selection).toBe(hub.selection);
    expect(viewReducer(hub, { type: "tab", id: "s", owner: owner("p", ["autre"]) }).selection).toEqual({ kind: "project", key: "p" });
  });

  it("conversation inconnue : la sélection ne bouge pas", () => {
    const v: View = { ...initialView, selection: { kind: "archives" } };
    expect(viewReducer(v, { type: "tab", id: "s", owner: null }).selection).toBe(v.selection);
  });

  it("fermer l'onglet affiché passe au suivant demandé, sinon à la vue", () => {
    const v: View = { ...initialView, activeTab: "s" };
    expect(viewReducer(v, { type: "tabClosed", id: "s" }).activeTab).toBeNull();
    expect(viewReducer(v, { type: "tabClosed", id: "s", next: "t" }).activeTab).toBe("t");
    expect(viewReducer(v, { type: "tabClosed", id: "x", next: "t" })).toBe(v);
  });

  it("un résultat archivé ouvre les archives, un résultat ouvert dans un onglet y va", () => {
    const v: View = { ...initialView, searchOpen: true };
    expect(viewReducer(v, { type: "reveal", focus: { ...focus, archived: true }, inTab: false, owner: null })).toEqual({
      selection: { kind: "archives" },
      searchOpen: false,
      focus: { ...focus, archived: true },
      activeTab: null,
    });
    expect(viewReducer(v, { type: "reveal", focus, inTab: true, owner: owner("p") })).toEqual({
      selection: { kind: "project", key: "p" },
      searchOpen: false,
      focus,
      activeTab: "s",
    });
  });

  it("un projet retiré n'est plus sélectionné", () => {
    const v: View = { ...initialView, selection: { kind: "project", key: "p" } };
    expect(viewReducer(v, { type: "deselectProject", key: "p" }).selection).toBeNull();
    expect(viewReducer(v, { type: "deselectProject", key: "q" })).toBe(v);
  });
});

describe("shownSelection", () => {
  it("les tâches planifiées sans leur module ne sont plus affichées", () => {
    const tasks = { kind: "scheduledTasks" } as const;
    expect(shownSelection(tasks, true, new Set(), false)).toBeNull();
    expect(shownSelection(tasks, true, new Set(), true)).toBe(tasks);
  });

  it("Chantier sans le module : son projet ; hub disparu : rien", () => {
    expect(shownSelection({ kind: "chantier", key: "p" }, false, new Set(), true)).toEqual({ kind: "project", key: "p" });
    expect(shownSelection({ kind: "hub", id: "h" }, true, new Set(), true)).toBeNull();
    const hub = { kind: "hub", id: "h" } as const;
    expect(shownSelection(hub, true, new Set(["h"]), true)).toBe(hub);
  });
});

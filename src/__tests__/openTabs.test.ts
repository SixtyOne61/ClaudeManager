// Onglets rouverts au démarrage (src/openTabs.ts) : ordre, onglet affiché, conversations ignorées,
// page rechargée, fermeture de l'app.
import { beforeEach, describe, expect, it, vi } from "vitest";

const running = vi.hoisted(() => new Set<string>());
vi.mock("../pty", () => ({ isTerminalRunning: (id: string) => running.has(id) }));

import type { ProjectInfo, SessionInfo } from "../api";
import { loadTabs, noteTabsReleased, restoreTabs, saveTabs } from "../openTabs";

const session = (id: string, over: Partial<SessionInfo> = {}) => ({ id, cwd: "C:\\p", title: `Titre ${id}`, messageCount: 3, worktree: null, ...over }) as SessionInfo;
const project = (over: Partial<ProjectInfo> = {}) => ({ key: "C--p", path: "C:\\p", exists: true, ...over }) as ProjectInfo;
const tab = (sessionId: string, isNew?: boolean) => ({ sessionId, cwd: "C:\\p", title: "Nouvelle conversation", isNew });

let known: Map<string, { s: SessionInfo; p: ProjectInfo }>;
const know = (s: SessionInfo, p = project()) => known.set(s.id, { s, p });
const restore = (enabled = true) => restoreTabs(loadTabs(), { enabled, find: (id) => known.get(id) ?? null, isRunning: (id) => running.has(id) });
const ids = (r: ReturnType<typeof restore>) => r.tabs.map((x) => x.sessionId);

beforeEach(() => {
  const disk = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => void disk.set(k, v) });
  running.clear();
  known = new Map();
  ["a", "b", "c"].forEach((id) => know(session(id)));
});

describe("redémarrage", () => {
  it("même ordre, même onglet affiché, tous en veille", () => {
    saveTabs([tab("c"), tab("a", true), tab("b")], "a");
    const r = restore();
    expect(ids(r)).toEqual(["c", "a", "b"]);
    expect(r.active).toBe("a");
    expect(r.tabs[1]).toEqual({ sessionId: "a", cwd: "C:\\p", title: "Titre a", restored: true });
    expect(r.tabs.every((x) => x.restored)).toBe(true);
  });

  it("vue principale affichée : aucun onglet affiché", () => {
    saveTabs([tab("a")], null);
    expect(restore().active).toBeNull();
  });

  it("ignore les conversations disparues, sans message ou au dossier disparu", () => {
    know(session("vide", { messageCount: 0 }));
    know(session("dossier"), project({ exists: false }));
    know(session("worktree", { worktree: { name: "w", path: "C:\\w", exists: false } }));
    saveTabs([tab("archivee"), tab("a"), tab("vide", true), tab("dossier"), tab("worktree"), tab("b")], "archivee");
    const r = restore();
    expect(ids(r)).toEqual(["a", "b"]);
    expect(r.active).toBeNull();
  });

  it("réglage coupé, rien d'enregistré ou contenu illisible : aucun onglet", () => {
    expect(ids(restore())).toEqual([]);
    saveTabs([tab("a")], "a");
    expect(restore(false)).toMatchObject({ tabs: [], active: null });
    localStorage.setItem("openTabs", "{");
    expect(ids(restore())).toEqual([]);
  });

  it("retient quand l'app a fermé ses terminaux, pas pour un onglet en veille", () => {
    saveTabs([tab("a"), tab("b")], "a");
    running.add("a");
    noteTabsReleased();
    running.clear();
    const r = restore();
    expect([...r.releasedAt.keys()]).toEqual(["a"]);
    expect(r.active).toBe("a");
  });
});

describe("page rechargée", () => {
  it("retrouve les terminaux ouverts, même sans fichier ou réglage coupé, sans doublon", () => {
    running.add("a").add("nouvelle");
    saveTabs([tab("nouvelle", true), tab("a"), tab("a"), tab("b")], "nouvelle");
    const r = restore();
    expect(ids(r)).toEqual(["nouvelle", "a", "b"]);
    expect(r.tabs.map((x) => !!x.restored)).toEqual([false, false, true]);
    expect(r.tabs[0].isNew).toBe(true);
    expect(r.active).toBe("nouvelle");
    expect(ids(restore(false))).toEqual(["nouvelle", "a"]);
  });
});

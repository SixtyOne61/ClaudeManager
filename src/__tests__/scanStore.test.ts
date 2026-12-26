import { describe, expect, it } from "vitest";
import type { ProjectInfo, ScanResult, SessionInfo } from "../api";
import { mergeScan } from "../scanStore";

const session = (id: string, modifiedMs = 1): SessionInfo => ({
  id,
  projectKey: "p",
  cwd: null,
  title: id,
  titleSource: "prompt",
  firstPrompt: null,
  createdAt: null,
  updatedAt: null,
  messageCount: 1,
  fileSize: 10,
  modifiedMs,
  skippedLines: 0,
  worktree: null,
});
const project = (key: string, sessions: SessionInfo[]): ProjectInfo => ({ key, path: null, exists: true, isTemp: false, noProject: false, lastActivity: null, sessions });
const scan = (projects: ProjectInfo[]): ScanResult => ({ projects, terminal: "t", claudeRoot: "r", appDir: "a", config: null });
/** Copie profonde, comme un nouveau JSON du backend. */
const fresh = (s: ScanResult): ScanResult => structuredClone(s);

describe("mergeScan", () => {
  it("renvoie l'ancien résultat quand rien n'a changé", () => {
    const prev = scan([project("a", [session("1"), session("2")]), project("b", [session("3")])]);
    expect(mergeScan(prev, fresh(prev))).toBe(prev);
  });

  it("garde les projets et conversations inchangés", () => {
    const prev = scan([project("a", [session("1"), session("2")]), project("b", [session("3")])]);
    const next = fresh(prev);
    next.projects[0].sessions[1] = session("2", 5);
    const merged = mergeScan(prev, next);
    expect(merged).not.toBe(prev);
    expect(merged.projects[1]).toBe(prev.projects[1]);
    expect(merged.projects[0]).not.toBe(prev.projects[0]);
    expect(merged.projects[0].sessions[0]).toBe(prev.projects[0].sessions[0]);
    expect(merged.projects[0].sessions[1].modifiedMs).toBe(5);
  });

  it("suit l'ordre, les ajouts et les retraits", () => {
    const prev = scan([project("a", [session("1"), session("2")])]);
    const next = fresh(prev);
    next.projects[0].sessions = [next.projects[0].sessions[1], session("4")];
    const merged = mergeScan(prev, next);
    expect(merged.projects[0].sessions.map((s) => s.id)).toEqual(["2", "4"]);
    expect(merged.projects[0].sessions[0]).toBe(prev.projects[0].sessions[1]);
  });

  it("voit un changement hors du fichier (worktree supprimé)", () => {
    const prev = scan([project("a", [{ ...session("1"), worktree: { name: "w", path: "x", exists: true } }])]);
    const next = fresh(prev);
    next.projects[0].sessions[0].worktree!.exists = false;
    expect(mergeScan(prev, next).projects[0].sessions[0].worktree?.exists).toBe(false);
  });
});

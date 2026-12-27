// Exécution d'une tâche planifiée : src/modules/scheduledTasks/runner.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Activity } from "../activity";
import type { Run } from "../modules/scheduledTasks/runs";
import type { ScheduledTask } from "../modules/scheduledTasks/task";

const api = vi.hoisted(() => ({
  scheduledTasksLoad: vi.fn(),
  scheduledTasksSave: vi.fn(),
  scheduledReport: vi.fn(),
  scheduledGitState: vi.fn(),
  scheduledGitChanges: vi.fn(),
  scheduledCleanSetup: vi.fn(),
  scheduledWorktreeCreate: vi.fn(),
  scheduledWorktreeCommit: vi.fn(),
  scheduledWorktreeHasWork: vi.fn(),
  scheduledWorktreeRemove: vi.fn(),
  keepAwake: vi.fn(),
  usageLimits: vi.fn(),
}));
const activity = vi.hoisted(() => ({
  current: new Map<string, Activity>(),
  listener: null as null | ((id: string, prev: Activity | null, next: Activity | null) => void),
}));
const terminals = vi.hoisted(() => new Set<string>());
const notifySystem = vi.hoisted(() => vi.fn());
const sendMessage = vi.hoisted(() => vi.fn());
const writeToTerminal = vi.hoisted(() => vi.fn());

vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), api }));
vi.mock("../activity", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../activity")>()),
  getActivity: (id: string) => activity.current.get(id) ?? null,
  onActivityChange: (f: typeof activity.listener) => {
    activity.listener = f;
    return () => {
      activity.listener = null;
    };
  },
}));
vi.mock("../async", async (importOriginal) => ({ ...(await importOriginal<typeof import("../async")>()), readWithRetry: (read: () => Promise<unknown>) => read() }));
vi.mock("../notify", () => ({ notifySystem }));
vi.mock("../pty", () => ({ isTerminalRunning: (id: string) => terminals.has(id), writeToTerminal }));
vi.mock("../conversation", () => ({ sendMessage }));

const task = (over: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: "t1",
  name: "Semaine",
  prompt: "Résume la semaine",
  projects: ["a"],
  action: "report",
  reportScope: "perProject",
  frequency: { kind: "daily", hour: 9, minute: 0 },
  permissionMode: "auto",
  enabled: false,
  handledUntil: 1000,
  ...over,
});

let disk: { tasks: ScheduledTask[]; runs: Run[] };
let runner: typeof import("../modules/scheduledTasks/runner");
let store: typeof import("../modules/scheduledTasks/store");
let stop: () => void = () => {};
const launch = vi.fn();
const close = vi.fn();
const enabled = vi.fn();
const projectPath = vi.fn();
const openConversations = vi.fn();

/** Lance l'app sur le contenu de `disk`. */
async function boot() {
  vi.resetModules();
  store = await import("../modules/scheduledTasks/store");
  runner = await import("../modules/scheduledTasks/runner");
  stop = runner.startRunner({ enabled, config: () => null, projectName: (key) => `Projet ${key}`, projectPath, noProject: () => ({ key: "none", path: "C:/app/no-project" }), launch, close, openConversations });
  await vi.advanceTimersByTimeAsync(10);
}
async function runNow(t = disk.tasks[0]) {
  await runner.runNow(t);
  await vi.advanceTimersByTimeAsync(10);
}
const run = () => store.getScheduledTasks()!.runs.slice(-1)[0];
const GIT = { repo: "C:/a", head: "h", files: {} };

/** La conversation change d'état ; null : fermée. */
async function becomes(a: Partial<Activity> | null, wait = 0) {
  const next: Activity | null = a && { sessionId: "s1", state: "waiting", kind: "turn", event: "Stop", at: 0, ...a };
  if (next) activity.current.set("s1", next);
  else {
    activity.current.delete("s1");
    terminals.delete("s1");
  }
  activity.listener?.("s1", null, next);
  await vi.advanceTimersByTimeAsync(wait);
}
const working = { state: "running", kind: "tool", event: "PreToolUse" } as const;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  activity.current.clear();
  terminals.clear();
  disk = { tasks: [task()], runs: [] };
  api.scheduledTasksLoad.mockImplementation(async () => structuredClone(disk));
  api.scheduledTasksSave.mockImplementation(async (data: typeof disk) => void (disk = structuredClone(data)));
  api.scheduledReport.mockResolvedValue("Compte rendu\n\n- Fait : lecture");
  api.scheduledGitState.mockResolvedValue(GIT);
  api.scheduledGitChanges.mockResolvedValue([]);
  api.keepAwake.mockResolvedValue(undefined);
  api.usageLimits.mockResolvedValue(null);
  sendMessage.mockResolvedValue(undefined);
  writeToTerminal.mockResolvedValue(undefined);
  enabled.mockReturnValue(true);
  projectPath.mockReturnValue("C:/a");
  openConversations.mockReturnValue([]);
  launch.mockImplementation(async (_k, _p, _t, _o, started: (id: string) => void) => {
    terminals.add("s1");
    started("s1");
    return null;
  });
  await boot();
});

afterEach(() => {
  stop();
  vi.useRealTimers();
});

describe("déroulement", () => {
  it("lance en lecture seule, après avoir enregistré le démarrage, puis garde le compte rendu tel quel", async () => {
    let savedStatus: string | undefined;
    launch.mockImplementationOnce(async (_k, _p, _t, _o, started: (id: string) => void) => {
      savedStatus = disk.runs[0]?.status.kind;
      terminals.add("s1");
      started("s1");
      return null;
    });
    await runNow();
    expect(savedStatus).toBe("running");
    const [key, path, prompt, options] = launch.mock.calls[0];
    expect([key, path]).toEqual(["a", "C:/a"]);
    expect(prompt).toMatch(/^Résume la semaine\n/);
    expect(prompt).toContain("Lecture seule");
    expect(options).toMatchObject({ permissionMode: "auto", disallowedTools: ["Edit", "Write", "NotebookEdit"] });
    expect(options.name).toMatch(/^Semaine · /);
    expect(store.isRunConversation("s1")).toBe(true);

    await becomes(working);
    await becomes({}, 3_000);
    expect(api.scheduledReport).toHaveBeenCalledWith("s1", "C:/a");
    expect(run()).toMatchObject({ status: { kind: "done" }, sessionId: "s1", scheduledFor: null, report: { text: "Compte rendu\n\n- Fait : lecture", warnings: [] } });
    expect(close).toHaveBeenCalledWith("s1");
    expect(disk.runs[0].status.kind).toBe("done");
    // « Lancer maintenant » n'active pas la tâche et ne décale pas son échéance.
    expect(disk.tasks[0]).toEqual(task());
  });

  it("attend la fin d'une tâche de fond, même après le rappel d'inactivité", async () => {
    await runNow();
    await becomes({ background: true }, 10_000);
    await becomes({ background: true, event: "Notification" }, 10_000);
    expect(run().status.kind).toBe("running");
    expect(close).not.toHaveBeenCalled();
    await becomes(working);
    await becomes({}, 3_000);
    expect(run().status.kind).toBe("done");
  });

  it("une reprise juste après la fin du tour annule la fin", async () => {
    await runNow();
    await becomes({}, 1_000);
    await becomes(working, 10_000);
    expect(run().status.kind).toBe("running");
    expect(api.scheduledReport).not.toHaveBeenCalled();
  });

  it.each([
    ["permission", { kind: "permission", event: "PermissionRequest" }],
    ["question", { kind: "question", event: "PermissionRequest" }],
    ["interruption", { event: "Interrupt" }],
  ] as [string, Partial<Activity>][])("%s : attend l'utilisateur, puis reprend", async (_name, a) => {
    await runNow();
    await becomes(a, 10_000);
    await becomes({ event: "Notification" }, 10_000);
    expect(run().status.kind).toBe("waitingUser");
    expect(close).not.toHaveBeenCalled();
    await becomes(working);
    expect(run().status.kind).toBe("running");
    await becomes({}, 3_000);
    expect(run().status.kind).toBe("done");
  });

  it("signale les fichiers changés, ou une comparaison impossible", async () => {
    api.scheduledGitChanges.mockResolvedValueOnce(["src/a.ts"]);
    await runNow();
    await becomes({}, 3_000);
    expect(api.scheduledGitChanges).toHaveBeenCalledWith(GIT, false);
    expect(run().report!.warnings).toEqual([{ code: "filesChanged", project: "a", files: ["src/a.ts"] }]);

    api.scheduledGitChanges.mockRejectedValueOnce("git");
    await runNow();
    await becomes({}, 3_000);
    expect(run().report!.warnings).toEqual([{ code: "notCompared", project: "a" }]);
  });

  it("projet sans git : pas de comparaison", async () => {
    api.scheduledGitState.mockResolvedValue(null);
    await runNow();
    await becomes({}, 3_000);
    expect(run().report!.warnings).toEqual([]);
    expect(api.scheduledGitChanges).not.toHaveBeenCalled();
  });

  it("ne lance pas deux fois la même tâche, ni une tâche impossible", async () => {
    await runNow();
    await runNow();
    await runNow(task({ id: "t2", projects: [] }));
    await runNow(task({ id: "t3", action: "cleanInPlace", reportScope: "global" }));
    expect(store.getScheduledTasks()!.runs).toHaveLength(1);
  });
});

/** Dossier de chaque projet, avec un espace ; `c` : dossier supprimé. */
const FOLDERS: Record<string, string> = { a: "C:/Mes projets/a", b: "C:/Mes projets/b", c: "C:/Mes projets/c" };
const MISSING = '{"uiError":"pty.folderMissing","params":{"path":"C:/Mes projets/c"}}';
async function bootWith(over: Partial<ScheduledTask>) {
  stop();
  disk = { tasks: [task(over)], runs: [] };
  projectPath.mockImplementation((key: string) => FOLDERS[key] ?? null);
  api.scheduledGitState.mockImplementation(async (path: string) => {
    if (path === FOLDERS.c) throw MISSING;
    return { ...GIT, repo: path };
  });
  await boot();
  await runNow();
}
const kindsOf = () => store.getScheduledTasks()!.runs.map((r) => r.status.kind);

describe("un compte rendu par projet", () => {
  it("l'un après l'autre, dans l'ordre, chacun dans son dossier", async () => {
    await bootWith({ projects: ["b", "a"] });
    expect(kindsOf()).toEqual(["running", "waiting"]);
    await becomes({}, 3_000);
    expect(kindsOf()).toEqual(["done", "running"]);
    await becomes({}, 3_000);
    expect(kindsOf()).toEqual(["done", "done"]);
    expect(launch.mock.calls.map((c) => c.slice(0, 2))).toEqual([["b", FOLDERS.b], ["a", FOLDERS.a]]);
    for (const [, , , options] of launch.mock.calls) expect(options.addDirs).toBeUndefined();
  });

  it("l'échec d'un projet n'arrête pas les suivants", async () => {
    await bootWith({ projects: ["a", "c", "b"] });
    await becomes({ kind: "error", event: "StopFailure", detail: "server_error" });
    await vi.advanceTimersByTimeAsync(10);
    const runs = store.getScheduledTasks()!.runs;
    expect(runs.map((r) => r.status)).toEqual([
      { kind: "failed", reason: { code: "turnError" } },
      { kind: "failed", reason: { code: "folderMissing" } },
      { kind: "running" },
    ]);
  });

  it("Arrêter : un seul projet, ou toute la tâche", async () => {
    await bootWith({ projects: ["a", "b", "d"] });
    runner.stopRun(store.getScheduledTasks()!.runs[0].id);
    await vi.advanceTimersByTimeAsync(10);
    expect(kindsOf()).toEqual(["failed", "running", "waiting"]);
    runner.stopTask("t1");
    await vi.advanceTimersByTimeAsync(10);
    expect(kindsOf()).toEqual(["failed", "failed", "failed"]);
    expect(launch).toHaveBeenCalledTimes(2);
  });
});

describe("compte rendu global", () => {
  const global = (projects: string[]) => bootWith({ projects, reportScope: "global" });

  it("une seule conversation hors projet, qui accède à tous les dossiers", async () => {
    await global(["a", "b"]);
    expect(launch).toHaveBeenCalledTimes(1);
    const [key, path, prompt, options] = launch.mock.calls[0];
    expect([key, path]).toEqual(["none", "C:/app/no-project"]);
    expect(options).toMatchObject({ addDirs: [FOLDERS.a, FOLDERS.b], disallowedTools: ["Edit", "Write", "NotebookEdit"] });
    expect(prompt).toContain("Projet a : `C:/Mes projets/a`");
    expect(prompt).toContain("Projet b : `C:/Mes projets/b`");
    expect(prompt).not.toContain("introuvable");
    await becomes({}, 3_000);
    expect(api.scheduledReport).toHaveBeenCalledWith("s1", "C:/app/no-project");
    expect(store.getScheduledTasks()!.runs).toMatchObject([{ status: { kind: "done" }, projects: ["a", "b"], report: { warnings: [] } }]);
  });

  it("dossier introuvable : signalé, sans bloquer les autres", async () => {
    await global(["a", "c", "b"]);
    const [, , prompt, options] = launch.mock.calls[0];
    expect(options.addDirs).toEqual([FOLDERS.a, FOLDERS.b]);
    expect(prompt).toMatch(/Dossier introuvable.* : Projet c\./);
    await becomes({}, 3_000);
    expect(run()).toMatchObject({ status: { kind: "done" }, report: { warnings: [{ code: "folderMissing", project: "c" }] } });
  });

  it("aucun dossier : échec, rien n'est lancé", async () => {
    await global(["c", "inconnu"]);
    expect(run().status).toEqual({ kind: "failed", reason: { code: "folderMissing" } });
    expect(launch).not.toHaveBeenCalled();
  });

  it("état git comparé dans chaque projet ; illisible au départ, le projet est lu quand même", async () => {
    api.scheduledGitChanges.mockImplementation(async (before: { repo: string }) => (before.repo === FOLDERS.b ? ["x.ts"] : []));
    await global(["a", "b"]);
    await becomes({}, 3_000);
    expect(api.scheduledGitChanges).toHaveBeenCalledTimes(2);
    expect(run().report!.warnings).toEqual([{ code: "filesChanged", project: "b", files: ["x.ts"] }]);

    api.scheduledGitState.mockRejectedValueOnce("git");
    await runNow();
    expect(launch.mock.calls[1][3].addDirs).toEqual([FOLDERS.a, FOLDERS.b]);
    await becomes({}, 3_000);
    expect(run().report!.warnings).toEqual([{ code: "notCompared", project: "a" }, { code: "filesChanged", project: "b", files: ["x.ts"] }]);
  });
});

describe("modifier le code", () => {
  const worktreeOf = (path: string, name: string) => ({ name, repo: path, path: `${path}/.claude/worktrees/${name}`, cwd: `${path}/.claude/worktrees/${name}`, branch: `worktree-${name}`, base: "abc1234def", baseBranch: "main" });
  const edit = async (over: Partial<ScheduledTask> = {}) => {
    stop();
    disk = { tasks: [task({ name: "Ménage d'été", action: "editCode", ...over })], runs: [] };
    api.scheduledWorktreeCreate.mockImplementation(async (path: string, name: string) => worktreeOf(path, name));
    api.scheduledWorktreeCommit.mockResolvedValue("f00ba42");
    api.scheduledWorktreeHasWork.mockResolvedValue(false);
    api.scheduledWorktreeRemove.mockResolvedValue(undefined);
    await boot();
    await runNow();
  };
  /** Fin du tour, puis terminal fermé par l'app. */
  const ends = async () => {
    await becomes({}, 3_000);
    terminals.clear();
  };

  it("dans un nouveau worktree, commité par l'app, branche à traiter", async () => {
    await edit();
    const { worktree } = run();
    expect(worktree).toMatchObject({ state: "open", baseBranch: "main" });
    expect(worktree!.name).toMatch(/^menage-d-ete-\d{4}-\d\d-\d\d-[0-9a-f]{4}$/);
    const [key, path, prompt, options] = launch.mock.calls[0];
    expect([key, path]).toEqual(["a", worktree!.cwd]);
    expect(prompt).toContain("Ne fais pas de commit");
    expect(prompt).not.toContain("Lecture seule");
    expect(options).toMatchObject({ permissionMode: "auto", inWorktree: { path: worktree!.path } });
    expect(options.disallowedTools).toBeUndefined();
    await ends();
    expect(api.scheduledWorktreeCommit).toHaveBeenCalledTimes(1);
    expect(api.scheduledWorktreeCommit.mock.calls[0][1]).toMatch(/^Ménage d'été\n\n/);
    expect(api.scheduledReport).toHaveBeenCalledWith("s1", worktree!.cwd);
    expect(disk.runs[0]).toMatchObject({ status: { kind: "done" }, report: { commit: "f00ba42", warnings: [] }, worktree: { state: "pending" } });
  });

  it("branche pas traitée : exécution suivante sautée, puis relancée une fois traitée", async () => {
    await edit();
    await ends();
    const first = run();
    await runNow();
    expect(run().status).toEqual({ kind: "skipped", reason: { code: "branchPending", branch: first.worktree!.branch } });
    expect(launch).toHaveBeenCalledTimes(1);
    await expect(runner.deleteRun(first)).rejects.toThrow();
    // Refusé par le backend (travail non commité) : toujours à traiter.
    api.scheduledWorktreeRemove.mockRejectedValueOnce("non commité");
    await expect(runner.closeBranch(first, false)).rejects.toBe("non commité");
    expect(disk.runs[0].worktree!.state).toBe("pending");
    // Conversation ouverte dans le worktree : refusé aussi.
    terminals.add("s1");
    await expect(runner.closeBranch(first, false)).rejects.toThrow();
    terminals.clear();
    await runner.closeBranch(first, false);
    expect(api.scheduledWorktreeRemove).toHaveBeenLastCalledWith(expect.objectContaining({ branch: first.worktree!.branch }), false);
    expect(disk.runs[0].worktree!.state).toBe("treated");
    await runNow();
    expect(run().status.kind).toBe("running");
  });

  it("une branche ne retient ni un autre projet, ni une autre tâche", async () => {
    await edit({ projects: ["a", "b"] });
    await ends();
    expect(run()).toMatchObject({ projects: ["b"], status: { kind: "running" } });
  });

  it("Jeter supprime aussi la branche ; le compte rendu peut ensuite être supprimé", async () => {
    await edit();
    await ends();
    await runner.closeBranch(run(), true);
    expect(api.scheduledWorktreeRemove).toHaveBeenCalledWith(expect.anything(), true);
    await runner.deleteRun(run());
    expect(disk.runs).toEqual([]);
  });

  it("aucun changement : rien à traiter, worktree retiré à l'exécution suivante", async () => {
    await edit();
    api.scheduledWorktreeCommit.mockResolvedValue(null);
    await ends();
    expect(run()).toMatchObject({ report: { commit: null }, worktree: { state: "unchanged" } });
    await runNow();
    expect(store.getScheduledTasks()!.runs.map((r) => [r.status.kind, r.worktree!.state])).toEqual([["done", "discarded"], ["running", "open"]]);
  });

  it("aucun changement, puis du travail ajouté par « Discuter » : sautée", async () => {
    await edit();
    api.scheduledWorktreeCommit.mockResolvedValue(null);
    await ends();
    api.scheduledWorktreeHasWork.mockResolvedValue(true);
    await runNow();
    expect(run().status.kind).toBe("skipped");
    expect(api.scheduledWorktreeRemove).not.toHaveBeenCalled();
  });

  it("aucun changement, puis worktree illisible : jamais retiré", async () => {
    await edit();
    api.scheduledWorktreeCommit.mockResolvedValue(null);
    await ends();
    expect(run().worktree!.state).toBe("unchanged");
    api.scheduledWorktreeHasWork.mockRejectedValue("index illisible");
    await runNow();
    expect(api.scheduledWorktreeRemove).not.toHaveBeenCalled();
    expect(store.getScheduledTasks()!.runs[0].worktree!.state).toBe("unchanged");
    expect(run().status.kind).toBe("running");
  });

  it("commit refusé : échec avec l'erreur, travail conservé et branche à traiter", async () => {
    await edit();
    api.scheduledWorktreeCommit.mockRejectedValue('{"uiError":"vcs.commandFailed","params":{"detail":"lint en échec"}}');
    api.scheduledWorktreeHasWork.mockResolvedValue(true);
    await ends();
    expect(run().status).toEqual({ kind: "failed", reason: { code: "commitFailed", error: "lint en échec" } });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(run().worktree!.state).toBe("pending");
    expect(api.scheduledWorktreeRemove).not.toHaveBeenCalled();
  });

  it("app fermée pendant l'exécution : le worktree est examiné à la réouverture", async () => {
    await edit();
    stop();
    api.scheduledWorktreeHasWork.mockResolvedValue(true);
    await boot();
    expect(run()).toMatchObject({ status: { reason: { code: "appClosed" } }, worktree: { state: "pending" } });
  });

  it("worktree impossible à créer : échec, rien n'est lancé", async () => {
    await edit();
    await ends();
    await runner.closeBranch(run(), true);
    api.scheduledWorktreeCreate.mockRejectedValue(MISSING);
    await runNow();
    expect(run().status).toEqual({ kind: "failed", reason: { code: "folderMissing" } });
    api.scheduledWorktreeCreate.mockRejectedValue("dépôt sans commit");
    await runNow();
    expect(run().status).toEqual({ kind: "failed", reason: { code: "launchFailed", error: "dépôt sans commit" } });
    expect(launch).toHaveBeenCalledTimes(1);
  });
});

describe("nettoyer sur place", () => {
  /** `other` : une conversation ouverte dans le projet, dans cet état. */
  const clean = async (over: Partial<ScheduledTask> = {}, other: Partial<Activity> | null = null) => {
    stop();
    disk = { tasks: [task({ name: "Ménage", action: "cleanInPlace", ...over })], runs: [] };
    api.scheduledCleanSetup.mockResolvedValue({ exe: "C:\\App\\cm.exe", dataDirs: ["C:\\data\\a"], open: ["dehors", "autre"] });
    openConversations.mockReturnValue([{ sessionId: "autre", project: "a" }, { sessionId: "veille", project: "b" }]);
    if (other) otherBecomes(other);
    await boot();
    await runNow();
  };
  const otherBecomes = (a: Partial<Activity>) => {
    const next: Activity = { sessionId: "autre", state: "waiting", kind: "turn", event: "Stop", at: 0, ...a };
    activity.current.set("autre", next);
    activity.listener?.("autre", null, next);
  };

  it("dans le dossier du projet, avec les conversations ouvertes et la commande de Corbeille", async () => {
    await clean();
    expect(api.scheduledCleanSetup).toHaveBeenCalledWith("a");
    const [key, path, prompt, options] = launch.mock.calls[0];
    expect([key, path]).toEqual(["a", "C:/a"]);
    expect(options.inWorktree).toBeUndefined();
    expect(options.disallowedTools).toBeUndefined();
    for (const id of ["autre", "veille", "dehors"]) expect(prompt.split(`- \`${id}\``)).toHaveLength(2);
    expect(prompt).toContain('"C:/App/cm.exe" trash');
    expect(prompt).toContain("C:\\data\\a");
  });

  it("fichier suivi changé : avertissement ; les fichiers non suivis ne comptent pas", async () => {
    api.scheduledGitChanges.mockResolvedValue(["src/a.ts"]);
    await clean();
    await becomes({}, 3_000);
    expect(api.scheduledGitChanges).toHaveBeenCalledWith(GIT, true);
    expect(run()).toMatchObject({ status: { kind: "done" }, report: { warnings: [{ code: "filesChanged", project: "a", files: ["src/a.ts"] }] } });
  });

  it.each([
    ["en cours", working],
    ["qui attend une tâche de fond", { background: true }],
  ] as [string, Partial<Activity>][])("conversation du projet %s : attend sa fin", async (_name, a) => {
    await clean({}, a);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(run().status.kind).toBe("waiting");
    expect(runner.isHeld(run())).toBe(true);
    expect(launch).not.toHaveBeenCalled();
    otherBecomes({});
    await vi.advanceTimersByTimeAsync(10);
    expect(run().status.kind).toBe("running");
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("conversation qui se met au travail pendant la préparation : attend de nouveau, puis part", async () => {
    await clean({ projects: [] });
    api.scheduledCleanSetup.mockImplementationOnce(async () => {
      otherBecomes(working);
      return { exe: "cm", dataDirs: [], open: [] };
    });
    await runNow(task({ action: "cleanInPlace" }));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(run().status.kind).toBe("waiting");
    expect(run().startedAt).toBeUndefined();
    expect(disk.runs[0].status.kind).toBe("waiting");
    expect(api.scheduledCleanSetup).toHaveBeenCalledTimes(1);
    expect(launch).not.toHaveBeenCalled();
    otherBecomes({});
    await vi.advanceTimersByTimeAsync(10);
    expect(run().status.kind).toBe("running");
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("conversation en cours dans un autre projet : n'attend pas", async () => {
    await clean({ projects: ["b"] }, working);
    expect(run().status.kind).toBe("running");
  });

  it("pendant qu'un projet est occupé, les suivants passent devant", async () => {
    await clean({ projects: ["a", "b"] }, working);
    expect(kindsOf()).toEqual(["waiting", "running"]);
    otherBecomes({});
    await vi.advanceTimersByTimeAsync(10);
    expect(kindsOf()).toEqual(["waiting", "running"]);
    await becomes({}, 3_000);
    expect(kindsOf()).toEqual(["running", "done"]);
  });

  it("projet qui n'est plus en git, ou état git illisible : échec, rien n'est lancé", async () => {
    api.scheduledGitState.mockResolvedValueOnce(null);
    await clean();
    expect(run().status).toMatchObject({ kind: "failed", reason: { code: "launchFailed" } });
    api.scheduledGitState.mockRejectedValueOnce("git");
    await runNow();
    expect(run().status).toEqual({ kind: "failed", reason: { code: "launchFailed", error: "git" } });
    expect(launch).not.toHaveBeenCalled();
  });
});

describe("notifications", () => {
  it("compte rendu prêt : une seule", async () => {
    await runNow();
    await becomes({}, 3_000);
    expect(notifySystem.mock.calls).toEqual([[null, "Semaine", "Compte rendu prêt (Projet a)"]]);
  });

  it("échec : une seule, avec la raison", async () => {
    await runNow();
    await becomes({ kind: "error", event: "StopFailure", detail: "server_error" });
    await becomes(null, 5_000);
    expect(notifySystem.mock.calls).toEqual([[null, "Semaine", "Échec (Projet a) : Claude s'est arrêté sur une erreur"]]);
  });

  it("rien ici pour une attente (signalée par l'état de la conversation), ni pour « Arrêter »", async () => {
    await runNow();
    await becomes({ kind: "permission", event: "PermissionRequest" });
    runner.stopRun(run().id);
    await becomes(null, 5_000);
    expect(notifySystem).not.toHaveBeenCalled();
  });
});

describe("limite d'utilisation", () => {
  const limited = { kind: "error", event: "StopFailure", detail: "rate_limit" } as const;
  const MIN = 60_000;
  const MENU = ["You've hit your limit · resets 3pm", "❯ 1. Stop and wait for limit to reset", "  2. Upgrade your plan", "Enter to confirm · Esc to cancel"];
  const full = (resetsAt: number) => ({ fiveHour: { usedPercentage: 100, resetsAt: resetsAt / 1000 }, sevenDay: null, at: Date.now() });
  /** Écran du terminal de `s1` ; null : aucun terminal affiché. */
  async function screen(lines: string[] | null, id = "s1") {
    const { registerScreen } = await import("../limitResume");
    const shown = { lines: lines ?? [] };
    const off = registerScreen(id, () => shown.lines);
    if (!lines) off();
    return shown;
  }

  it("heure connue : attend la remise à zéro + 1 min, puis relance et finit", async () => {
    disk.tasks.push(task({ id: "t2", name: "Autre" }));
    stop();
    await boot();
    await runNow();
    await runNow(disk.tasks[1]);
    await screen([]);
    const reset = Date.now() + 30 * MIN;
    api.usageLimits.mockResolvedValue(full(reset));
    await becomes(limited, 0);
    const first = () => store.getScheduledTasks()!.runs[0];
    expect(first().status).toEqual({ kind: "waitingLimit", until: reset + MIN, known: true });
    expect(run().status.kind).toBe("waiting");
    expect(api.keepAwake.mock.calls).toEqual([["scheduledTasks", true]]);
    expect(notifySystem.mock.calls).toEqual([[null, "Semaine", expect.stringMatching(/^Limite d'utilisation atteinte \(Projet a\) : reprise vers /)]]);

    // Le rappel d'inactivité ne change rien.
    await becomes({ event: "Notification" }, 31 * MIN - 1_000);
    expect(sendMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(sendMessage.mock.calls).toEqual([["s1", expect.stringContaining("reprends la tâche")]]);
    expect(first().status.kind).toBe("running");
    expect(launch).toHaveBeenCalledTimes(1);
    await becomes(working);
    await becomes({}, 3_000);
    expect(first().status.kind).toBe("done");
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it("heure inconnue : nouvel essai après 15 min ; limite encore atteinte : nouvelle attente", async () => {
    await runNow();
    await screen([]);
    await becomes(limited, 0);
    expect(run().status).toMatchObject({ kind: "waitingLimit", known: false });

    // Le relevé, plus récent, annonce une remise à zéro : rien n'est tapé avant.
    const reset = Date.now() + 40 * MIN;
    api.usageLimits.mockResolvedValue(full(reset));
    await vi.advanceTimersByTimeAsync(15 * MIN);
    expect(run().status).toEqual({ kind: "waitingLimit", until: reset + MIN, known: true });
    expect(sendMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(26 * MIN);
    expect(sendMessage).toHaveBeenCalledTimes(1);

    // La reprise retombe sur la limite.
    await becomes(working);
    await becomes(limited, 0);
    expect(run().status).toMatchObject({ kind: "waitingLimit", known: false });
    await vi.advanceTimersByTimeAsync(15 * MIN);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });

  it("menu de la limite fermé avant de relancer", async () => {
    await runNow();
    const shown = await screen(MENU);
    writeToTerminal.mockImplementation(async () => void (shown.lines = []));
    await becomes(limited, 15 * MIN + 2_000);
    expect(writeToTerminal.mock.calls).toEqual([["s1", "\r"]]);
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["menu non reconnu", ["Do you want to proceed?", "❯ 1. Yes", "  2. No", "Enter to confirm · Esc to cancel"]],
    ["écran illisible", null],
  ])("%s : rien n'est tapé, attend l'utilisateur avec une notification", async (_name, lines) => {
    await runNow();
    await screen(lines);
    await becomes(limited, 0);
    notifySystem.mockClear();
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(run().status.kind).toBe("waitingUser");
    expect(sendMessage).not.toHaveBeenCalled();
    expect(writeToTerminal).not.toHaveBeenCalled();
    expect(notifySystem.mock.calls).toEqual([[null, "Semaine", expect.stringMatching(/^Attend ta réponse \(Projet a\)/)]]);
    expect(api.keepAwake).toHaveBeenLastCalledWith("scheduledTasks", false);
    await becomes(working);
    expect(run().status.kind).toBe("running");
  });

  it("relancée par l'utilisateur ou arrêtée pendant l'attente : l'app ne tape rien", async () => {
    await runNow();
    await screen([]);
    await becomes(limited, 0);
    await becomes(working, 60 * MIN);
    expect(run().status.kind).toBe("running");
    await becomes(limited, 0);
    runner.stopRun(run().id);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(run().status).toEqual({ kind: "failed", reason: { code: "stopped" } });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("repartie pendant le relevé de la limite : reste en cours", async () => {
    await runNow();
    let release!: () => void;
    api.usageLimits.mockImplementationOnce(() => new Promise((r) => (release = () => r(null))));
    await becomes(limited, 0);
    await becomes(working);
    release();
    await vi.advanceTimersByTimeAsync(10);
    expect(run().status.kind).toBe("running");
  });
});

describe("module désactivé pendant une exécution", () => {
  it("celle qui attend repart à la réactivation, sans autre changement", async () => {
    disk.tasks.push(task({ id: "t2", name: "Autre" }));
    stop();
    await boot();
    await runNow();
    await runNow(disk.tasks[1]);
    enabled.mockReturnValue(false);
    await becomes({}, 3_000);
    expect(store.getScheduledTasks()!.runs.map((r) => r.status.kind)).toEqual(["done", "waiting"]);
    expect(launch).toHaveBeenCalledTimes(1);
    enabled.mockReturnValue(true);
    await runner.checkDue();
    await vi.advanceTimersByTimeAsync(10);
    expect(run().status.kind).toBe("running");
    expect(launch).toHaveBeenCalledTimes(2);
  });
});

describe("échéances", () => {
  const at = (s: string) => new Date(s.replace(" ", "T")).getTime();
  /** Ouvre l'app à cette heure ; échéance chaque jour à 9 h, traitée jusqu'au 1er juin 10 h. */
  async function openAt(time: string, tasks = [{}]) {
    stop();
    vi.setSystemTime(at(time));
    disk = { tasks: tasks.map((over) => task({ enabled: true, handledUntil: at("2026-06-01 10:00"), ...over })), runs: [] };
    await boot();
  }
  const reopen = async (time: string) => {
    stop();
    activity.current.clear();
    terminals.clear();
    vi.setSystemTime(at(time));
    await boot();
  };
  const runs = () => store.getScheduledTasks()!.runs;
  const kinds = () => runs().map((r) => r.status.kind);

  it("à l'heure prévue, app ouverte : une seule fois", async () => {
    await openAt("2026-06-02 08:58");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(runs()).toEqual([]);
    await vi.advanceTimersByTimeAsync(80_000);
    expect(run()).toMatchObject({ status: { kind: "running" }, scheduledFor: at("2026-06-02 09:00") });
    await becomes({}, 3_000);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(kinds()).toEqual(["done"]);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("rattrapage unique à l'ouverture, avec l'heure prévue, enregistré avant le lancement", async () => {
    let saved: typeof disk | undefined;
    launch.mockImplementationOnce(async (_k, _p, _t, _o, started: (id: string) => void) => {
      saved = structuredClone(disk);
      started("s1");
      return null;
    });
    await openAt("2026-06-05 14:00");
    expect(saved).toMatchObject({ tasks: [{ handledUntil: at("2026-06-05 09:00") }], runs: [{ status: { kind: "running" }, scheduledFor: at("2026-06-05 09:00") }] });
    await reopen("2026-06-05 15:00");
    expect(kinds()).toEqual(["failed"]);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("sortie de veille : vérifiée au premier relevé, un seul lancement", async () => {
    await openAt("2026-06-01 22:00");
    vi.setSystemTime(at("2026-06-04 11:30"));
    expect(launch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10_100);
    expect(runs()).toMatchObject([{ status: { kind: "running" }, scheduledFor: at("2026-06-04 09:00") }]);
  });

  it("app fermée entre l'enregistrement de l'échéance et le démarrage : lancée une fois à la réouverture", async () => {
    // Le démarrage n'atteint jamais le disque : l'app se ferme juste avant.
    api.scheduledTasksSave.mockImplementationOnce(async (data: typeof disk) => void (disk = structuredClone(data))).mockImplementationOnce(() => new Promise(() => {}));
    await openAt("2026-06-02 09:30");
    expect(launch).not.toHaveBeenCalled();
    expect(disk).toMatchObject({ tasks: [{ handledUntil: at("2026-06-02 09:00") }], runs: [{ status: { kind: "waiting" } }] });
    await reopen("2026-06-02 09:40");
    expect(kinds()).toEqual(["running"]);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("échéance impossible à enregistrer : rien n'est lancé", async () => {
    api.scheduledTasksSave.mockRejectedValue("disque plein");
    await openAt("2026-06-02 09:30");
    expect(kinds()).toEqual(["failed"]);
    expect(launch).not.toHaveBeenCalled();
  });

  it("lecture impossible à l'ouverture : rattrapée à la minute suivante", async () => {
    api.scheduledTasksLoad.mockRejectedValueOnce("verrouillé");
    await openAt("2026-06-02 09:30");
    expect(launch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(70_000);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("deux tâches à la même heure : la seconde attend la fin de la première", async () => {
    await openAt("2026-06-02 08:59", [{}, { id: "t2", name: "Autre" }]);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(kinds()).toEqual(["running", "waiting"]);
    await becomes({ kind: "permission", event: "PermissionRequest" }, 120_000);
    expect(kinds()).toEqual(["waitingUser", "waiting"]);
    await becomes({}, 3_000);
    expect(kinds()).toEqual(["done", "running"]);
    expect(launch).toHaveBeenCalledTimes(2);
  });

  it("tâche désactivée pendant que son échéance attend : retirée, même si la tâche est réactivée ensuite", async () => {
    await openAt("2026-06-02 09:30", [{}, { id: "t2", name: "Autre" }]);
    expect(kinds()).toEqual(["running", "waiting"]);
    await store.setTaskEnabled("t2", false);
    await vi.advanceTimersByTimeAsync(10);
    expect(kinds()).toEqual(["running"]);
    await store.setTaskEnabled("t2", true);
    await becomes({}, 3_000);
    await vi.advanceTimersByTimeAsync(70_000);
    expect(kinds()).toEqual(["done"]);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("« Lancer maintenant » sur une tâche inactive attend son tour, puis part", async () => {
    await openAt("2026-06-02 09:30", [{}, { id: "t2", name: "Autre", enabled: false }]);
    await runNow(disk.tasks[1]);
    expect(kinds()).toEqual(["running", "waiting"]);
    await becomes({}, 3_000);
    expect(kinds()).toEqual(["done", "running"]);
  });

  it("« Lancer maintenant » ne décale pas l'échéance suivante", async () => {
    await openAt("2026-06-01 20:00");
    await runNow();
    await becomes({}, 3_000);
    vi.setSystemTime(at("2026-06-02 09:00"));
    await vi.advanceTimersByTimeAsync(10_100);
    expect(runs().map((r) => r.scheduledFor)).toEqual([null, at("2026-06-02 09:00")]);
  });

  it("tâche inactive ou impossible à lancer : rien ne se lance", async () => {
    await openAt("2026-06-02 09:30", [{ enabled: false }, { id: "t2", action: "cleanInPlace", reportScope: "global" }]);
    expect(runs()).toEqual([]);
    expect(disk.tasks.map((x) => x.handledUntil)).toEqual([at("2026-06-01 10:00"), at("2026-06-02 09:00")]);
  });

  it("module désactivé : rien n'est traité, et la réactivation ne rattrape rien", async () => {
    enabled.mockReturnValue(false);
    await openAt("2026-06-02 08:59");
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(runs()).toEqual([]);
    expect(disk.tasks[0].handledUntil).toBe(at("2026-06-01 10:00"));

    enabled.mockReturnValue(true);
    await runner.checkDue();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(runs()).toEqual([]);
    // Fermée puis rouverte : toujours rien, puis l'échéance suivante part normalement.
    await reopen("2026-06-02 12:00");
    expect(runs()).toEqual([]);
    vi.setSystemTime(at("2026-06-03 09:00"));
    await vi.advanceTimersByTimeAsync(10_100);
    expect(run()).toMatchObject({ scheduledFor: at("2026-06-03 09:00") });
  });
});

describe("ordinateur éveillé", () => {
  it("pendant l'exécution, sous son propre nom ; relâché quand elle attend l'utilisateur", async () => {
    await runNow();
    expect(api.keepAwake.mock.calls).toEqual([["scheduledTasks", true]]);
    await becomes({ kind: "permission", event: "PermissionRequest" });
    expect(api.keepAwake).toHaveBeenLastCalledWith("scheduledTasks", false);
    await becomes(working);
    expect(api.keepAwake).toHaveBeenLastCalledWith("scheduledTasks", true);
    await becomes({}, 3_000);
    expect(api.keepAwake.mock.calls).toHaveLength(4);
    expect(api.keepAwake).toHaveBeenLastCalledWith("scheduledTasks", false);
  });
});

describe("hand off", () => {
  it("refusé tant que l'exécution est engagée, puis de nouveau possible", async () => {
    const { handoffBlocker } = await import("../handoff");
    await runNow();
    const over = (event: string, background = false): Activity => ({ sessionId: "s1", state: "waiting", kind: "turn", event, at: 0, background });
    expect(handoffBlocker("s1", over("Stop", true), null)).not.toBeNull();
    await becomes(over("Interrupt"));
    expect(handoffBlocker("s1", over("Interrupt"), null)).not.toBeNull();
    expect(handoffBlocker("autre", over("Interrupt"), null)).toBeNull();
    runner.stopRun(run().id);
    expect(handoffBlocker("s1", over("Stop"), null)).toBeNull();
  });
});

describe("échecs", () => {
  const failed = (reason: object) => expect(run().status).toMatchObject({ kind: "failed", reason });

  it("dossier introuvable", async () => {
    projectPath.mockReturnValueOnce(null);
    await runNow();
    failed({ code: "folderMissing" });
    api.scheduledGitState.mockRejectedValueOnce('{"uiError":"pty.folderMissing","params":{"path":"C:/a"}}');
    await runNow();
    failed({ code: "folderMissing" });
    expect(launch).not.toHaveBeenCalled();
  });

  it("démarrage non enregistré : rien n'est lancé", async () => {
    api.scheduledTasksSave.mockResolvedValueOnce(undefined).mockRejectedValueOnce("disque plein");
    await runNow();
    failed({ code: "launchFailed", error: "disque plein" });
    expect(launch).not.toHaveBeenCalled();
  });

  it("Claude ne démarre pas", async () => {
    launch.mockResolvedValueOnce("pas démarré");
    await runNow();
    failed({ code: "launchFailed", error: "pas démarré" });
  });

  it("erreur pendant le tour", async () => {
    await runNow();
    await becomes({ kind: "error", event: "StopFailure", detail: "server_error" });
    failed({ code: "turnError" });
    expect(close).toHaveBeenCalledWith("s1");
  });

  it("aucun compte rendu", async () => {
    api.scheduledReport.mockResolvedValue(null);
    await runNow();
    await becomes({}, 3_000);
    failed({ code: "noReport" });
  });

  it("conversation fermée", async () => {
    await runNow();
    await becomes(null, 5_000);
    failed({ code: "closed" });
  });

  it("Arrêter : conversation fermée, et la raison reste « arrêtée »", async () => {
    await runNow();
    runner.stopRun(run().id);
    expect(close).toHaveBeenCalledWith("s1");
    await becomes(null, 5_000);
    failed({ code: "stopped" });
    // Déjà finie : sans effet.
    runner.stopRun(run().id);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("app fermée : échouée au lancement suivant, enregistrée, et pas relancée", async () => {
    await runNow();
    stop();
    await boot();
    failed({ code: "appClosed" });
    expect(disk.runs[0].status).toEqual({ kind: "failed", reason: { code: "appClosed" } });
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("module désactivé, ou tâche supprimée avant le départ : rien ne se lance", async () => {
    enabled.mockReturnValue(false);
    await runNow();
    expect(run().status.kind).toBe("waiting");
    enabled.mockReturnValue(true);
    await store.updateScheduledTasks(() => []);
    await vi.advanceTimersByTimeAsync(10);
    expect(store.getScheduledTasks()!.runs).toEqual([]);
    expect(launch).not.toHaveBeenCalled();
  });
});

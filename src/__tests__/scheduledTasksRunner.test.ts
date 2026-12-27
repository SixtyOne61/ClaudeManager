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
  keepAwake: vi.fn(),
}));
const activity = vi.hoisted(() => ({
  current: new Map<string, Activity>(),
  listener: null as null | ((id: string, prev: Activity | null, next: Activity | null) => void),
}));
const terminals = vi.hoisted(() => new Set<string>());
const notifySystem = vi.hoisted(() => vi.fn());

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
vi.mock("../async", () => ({ readWithRetry: (read: () => Promise<unknown>) => read() }));
vi.mock("../notify", () => ({ notifySystem }));
vi.mock("../pty", () => ({ isTerminalRunning: (id: string) => terminals.has(id) }));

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

/** Lance l'app sur le contenu de `disk`. */
async function boot() {
  vi.resetModules();
  store = await import("../modules/scheduledTasks/store");
  runner = await import("../modules/scheduledTasks/runner");
  stop = runner.startRunner({ enabled, config: () => null, projectName: (key) => `Projet ${key}`, projectPath, launch, close });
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
  enabled.mockReturnValue(true);
  projectPath.mockReturnValue("C:/a");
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
    ["limite d'utilisation", { kind: "error", event: "StopFailure", detail: "rate_limit" }],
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
    expect(api.scheduledGitChanges).toHaveBeenCalledWith(GIT);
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

  it("ne lance pas deux fois la même tâche, ni une tâche hors de cette tranche", async () => {
    await runNow();
    await runNow();
    await runNow(task({ id: "t2", projects: ["a", "b"] }));
    await runNow(task({ id: "t3", action: "editCode" }));
    expect(store.getScheduledTasks()!.runs).toHaveLength(1);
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

  it("tâche inactive ou pas encore prise en charge : rien ne se lance", async () => {
    await openAt("2026-06-02 09:30", [{ enabled: false }, { id: "t2", projects: ["a", "b"] }]);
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

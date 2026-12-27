// Enregistrement des tâches planifiées (src/modules/scheduledTasks/store.ts) et projet supprimé.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { markRead, type Run } from "../modules/scheduledTasks/runs";
import { withoutProject, type ScheduledTask } from "../modules/scheduledTasks/task";

const api = vi.hoisted(() => ({ scheduledTasksLoad: vi.fn(), scheduledTasksSave: vi.fn() }));
vi.mock("../api", async (importOriginal) => ({ ...(await importOriginal<typeof import("../api")>()), api }));

const task = (over: Partial<ScheduledTask> = {}): ScheduledTask => ({
  id: "t1",
  name: "Résumé",
  prompt: "Résume la semaine",
  projects: ["a", "b"],
  action: "report",
  reportScope: "perProject",
  frequency: { kind: "daily", hour: 9, minute: 0 },
  permissionMode: "auto",
  enabled: true,
  handledUntil: 1000,
  ...over,
});

/** Fichier du dossier de l'app, relu tel qu'il a été écrit. */
let disk: string | null;
/** Nouvelle session de l'app : module rechargé, rien en mémoire. */
async function restart() {
  vi.resetModules();
  return import("../modules/scheduledTasks/store");
}
const saved = () => JSON.parse(disk!) as { tasks: ScheduledTask[]; runs: Run[] };

beforeEach(() => {
  vi.resetAllMocks();
  disk = null;
  api.scheduledTasksLoad.mockImplementation(async () => (disk === null ? null : JSON.parse(disk)));
  api.scheduledTasksSave.mockImplementation(async (data: unknown) => void (disk = JSON.stringify(data)));
});

describe("enregistrement", () => {
  it("crée, modifie et supprime une tâche, relue après un redémarrage", async () => {
    let store = await restart();
    await store.storeTask(task());
    await store.storeTask(task({ id: "t2", name: "Autre" }));
    // Créée : aucun rattrapage des échéances passées.
    expect(saved().tasks[0].handledUntil).toBeGreaterThan(1000);

    store = await restart();
    const handledUntil = saved().tasks[0].handledUntil;
    await store.storeTask(task({ name: "Renommée", handledUntil: 0 }));
    expect(saved().tasks.map((x) => x.name)).toEqual(["Renommée", "Autre"]);
    expect(saved().tasks[0].handledUntil).toBe(handledUntil);

    store = await restart();
    await store.updateScheduledTasks((tasks) => tasks.filter((x) => x.id !== "t1"));
    expect(saved().tasks.map((x) => x.id)).toEqual(["t2"]);
  });

  it("n'écrit rien quand rien ne change", async () => {
    const store = await restart();
    await store.updateScheduledTasks((tasks) => withoutProject(tasks, "a"));
    expect(api.scheduledTasksSave).not.toHaveBeenCalled();
  });

  it("garde les exécutions ; celle qui tournait à la fermeture est échouée", async () => {
    const run = { id: "r1", taskId: "t1", taskName: "Résumé", action: "report", projects: ["a"], global: false, scheduledFor: null, createdAt: 1, status: { kind: "running" } };
    disk = JSON.stringify({ tasks: [task()], runs: [run] });
    const store = await restart();
    await store.storeTask(task({ name: "Renommée" }));
    expect(saved().runs).toMatchObject([{ id: "r1", status: { kind: "failed", reason: { code: "appClosed" } } }]);
  });

  it("garde les comptes rendus lus, et les 200 derniers", async () => {
    const run = (n: number): Run => ({ id: `r${n}`, taskId: "t1", taskName: "Résumé", action: "report", projects: ["a"], global: false, scheduledFor: null, createdAt: n, status: { kind: "done" }, report: { text: "CR", warnings: [] } });
    disk = JSON.stringify({ tasks: [task()], runs: [...Array.from({ length: 200 }, (_, i) => run(i)), { ...run(200), status: { kind: "waiting" }, report: undefined }] });
    let store = await restart();
    await store.updateRuns((runs) => markRead(runs, "r5"));
    store.dispatchRun("r200", { type: "start", now: 1 });
    expect(store.getScheduledTasks()!.runs).toHaveLength(201);
    await store.dispatchRun("r200", { type: "finish", report: { text: "CR", warnings: [] }, now: 2 }).saved;
    expect(saved().runs).toHaveLength(200);
    expect(saved().runs[0].id).toBe("r1");

    store = await restart();
    await store.loadScheduledTasks();
    expect(store.getScheduledTasks()!.runs.find((r) => r.id === "r5")!.read).toBe(true);
  });

  it("ignore ce qui n'a pas la forme attendue", async () => {
    disk = JSON.stringify({
      tasks: [
        null,
        { id: "x" },
        task(),
        task({ id: "t3", frequency: { kind: "weekly", hour: 9, minute: 0 } as never }),
        task({ id: "t4", frequency: { kind: "daily" } as never }),
        task({ id: "t5", frequency: { kind: "monthly", hour: 9, minute: 0 } as never }),
        task({ id: "t6", frequency: { kind: "autre", hour: 9, minute: 0 } as never }),
      ],
      runs: "?",
    });
    const store = await restart();
    await store.storeTask(task({ id: "t2" }));
    expect(saved().tasks.map((x) => x.id)).toEqual(["t1", "t2"]);
    expect(saved().runs).toEqual([]);
  });

  it("ignore une exécution ou un compte rendu incomplet", async () => {
    const run = { id: "ok", taskId: "t1", projects: ["a"], status: { kind: "done" }, report: { text: "CR", warnings: [] } };
    disk = JSON.stringify({
      tasks: [],
      runs: [
        null,
        { ...run, id: "sans projets", projects: undefined },
        { ...run, id: "sans avertissements", report: { text: "CR" } },
        { ...run, id: "sans texte", report: { warnings: [] } },
        { ...run, id: "compte rendu null", report: null },
        run,
        { ...run, id: "échec", status: { kind: "failed", reason: { code: "closed" } }, report: undefined },
      ],
    });
    const store = await restart();
    await store.loadScheduledTasks();
    expect(store.getScheduledTasks()!.runs.map((r) => r.id)).toEqual(["ok", "échec"]);
  });

  it("active la version courante d'une tâche, et ne recrée pas une tâche supprimée", async () => {
    const store = await restart();
    await store.storeTask(task({ enabled: false }));
    await store.storeTask(task({ name: "Renommée", enabled: false }));
    await store.setTaskEnabled("t1", true);
    expect(saved().tasks).toMatchObject([{ name: "Renommée", enabled: true }]);
    await store.updateScheduledTasks(() => []);
    await store.setTaskEnabled("t1", true);
    expect(saved().tasks).toEqual([]);
  });

  it("lecture impossible : rien n'est écrasé, et l'essai suivant relit", async () => {
    disk = JSON.stringify({ tasks: [task()], runs: [] });
    api.scheduledTasksLoad.mockRejectedValueOnce("verrouillé");
    const store = await restart();
    await expect(store.storeTask(task({ id: "t2" }))).rejects.toBe("verrouillé");
    expect(api.scheduledTasksSave).not.toHaveBeenCalled();
    await store.storeTask(task({ id: "t2" }));
    expect(saved().tasks.map((x) => x.id)).toEqual(["t1", "t2"]);
  });

  it("un enregistrement refusé est signalé, sans bloquer les suivants", async () => {
    const store = await restart();
    api.scheduledTasksSave.mockRejectedValueOnce("disque plein");
    await expect(store.storeTask(task())).rejects.toBe("disque plein");
    await store.storeTask(task({ id: "t2" }));
    expect(saved().tasks.map((x) => x.id)).toEqual(["t1", "t2"]);
  });
});

describe("projet supprimé de l'app", () => {
  it("est retiré des tâches ; une tâche sans projet devient inactive", () => {
    const tasks = [task(), task({ id: "t2", projects: ["a"] }), task({ id: "t3", projects: ["b"] })];
    const next = withoutProject(tasks, "a");
    expect(next.map((x) => [x.projects, x.enabled])).toEqual([[["b"], true], [[], false], [["b"], true]]);
    expect(next[2]).toBe(tasks[2]);
    expect(withoutProject(tasks, "absent")).toBe(tasks);
  });
});

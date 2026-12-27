// Tâches planifiées et leurs exécutions : gardées ici, hors de la configuration, et enregistrées
// dans `scheduled-tasks.json` du dossier de l'app (voir src-tauri/src/scheduled_tasks.rs), pour
// la même raison que les files de tickets (voir ../chantier/queueStore.ts).
//
// - loadScheduledTasks()        lecture (une seule fois si elle réussit)
// - updateScheduledTasks(f)     change les tâches et les enregistre, après les avoir lues
// - storeTask(task)             crée ou remplace une tâche (règles de rattrapage de schedule.ts)
// - setTaskEnabled(id, on)      active ou désactive une tâche, sans toucher au reste
// - useScheduledTasks()         tâches et exécutions (composants React) ; null : pas encore lues
//
// Si la lecture échoue, rien n'est enregistré : le fichier garde son contenu, et le prochain
// appel relit.

import { useSyncExternalStore } from "react";
import { api } from "../../api";
import { afterRestart, type Run } from "./runs";
import { saveTask } from "./schedule";
import { validFrequency, type ScheduledTask } from "./task";

interface ScheduledTasks {
  tasks: ScheduledTask[];
  /** De la plus ancienne à la plus récente. */
  runs: Run[];
}

let state: ScheduledTasks | null = null;
let loading: Promise<void> | null = null;
let saving: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

function set(next: ScheduledTasks) {
  state = next;
  listeners.forEach((f) => f());
}

function isTask(x: ScheduledTask | null): boolean {
  const f = x?.frequency;
  return (
    !!x &&
    [x.id, x.name, x.prompt].every((s) => typeof s === "string") &&
    typeof x.handledUntil === "number" &&
    Array.isArray(x.projects) &&
    !!f &&
    (f.kind !== "weekly" || Array.isArray(f.days)) &&
    validFrequency(f)
  );
}

const isRun = (x: Run | null) => !!x && typeof x.id === "string" && typeof x.taskId === "string" && !!x.status;

/** Contenu du fichier ; ce qui n'a pas la forme attendue est ignoré. */
function parse(raw: unknown): ScheduledTasks {
  const { tasks, runs } = (raw && typeof raw === "object" ? raw : {}) as Partial<ScheduledTasks>;
  return {
    tasks: Array.isArray(tasks) ? tasks.filter(isTask) : [],
    runs: afterRestart(Array.isArray(runs) ? runs.filter(isRun) : [], Date.now()),
  };
}

export function loadScheduledTasks(): Promise<void> {
  loading ??= api.scheduledTasksLoad().then(
    (raw) => set(parse(raw)),
    (e) => {
      loading = null;
      throw e;
    },
  );
  return loading;
}

/** Rejetée si la lecture ou l'enregistrement échoue. Rien n'est écrit si `change` ne change rien. */
export async function updateScheduledTasks(change: (tasks: ScheduledTask[]) => ScheduledTask[]): Promise<void> {
  await loadScheduledTasks();
  const prev = state!;
  const tasks = change(prev.tasks);
  if (tasks === prev.tasks) return;
  const next = { ...prev, tasks };
  set(next);
  const saved = saving.then(() => api.scheduledTasksSave(next));
  saving = saved.catch(() => {});
  await saved;
}

export function storeTask(task: ScheduledTask): Promise<void> {
  return updateScheduledTasks((tasks) => {
    const prev = tasks.find((x) => x.id === task.id) ?? null;
    const next = saveTask(prev, task, Date.now());
    return prev ? tasks.map((x) => (x === prev ? next : x)) : [...tasks, next];
  });
}

/** Part de la version courante de la tâche ; supprimée entre-temps, elle ne revient pas. */
export function setTaskEnabled(id: string, enabled: boolean): Promise<void> {
  return updateScheduledTasks((tasks) => {
    const prev = tasks.find((x) => x.id === id);
    if (!prev || prev.enabled === enabled) return tasks;
    const next = saveTask(prev, { ...prev, enabled }, Date.now());
    return tasks.map((x) => (x === prev ? next : x));
  });
}

function subscribe(f: () => void): () => void {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

const getState = () => state;

export function useScheduledTasks(): ScheduledTasks | null {
  return useSyncExternalStore(subscribe, getState);
}

// Tâches planifiées et leurs exécutions : gardées ici, hors de la configuration, et enregistrées
// dans `scheduled-tasks.json` du dossier de l'app (voir src-tauri/src/scheduled_tasks.rs), pour
// la même raison que les files de tickets (voir ../chantier/queueStore.ts).
//
// - loadScheduledTasks()        lecture (une seule fois si elle réussit)
// - updateData(f)               change tâches et exécutions d'un seul enregistrement, après les avoir lues
// - updateScheduledTasks(f)     les tâches seulement
// - storeTask(task)             crée ou remplace une tâche (règles de rattrapage de schedule.ts)
// - setTaskEnabled(id, on)      active ou désactive une tâche, sans toucher au reste
// - updateRuns(f)               les exécutions seulement
// - dispatchRun(id, ev)         transition d'une exécution (runs.ts), tout de suite ; après la lecture
// - getScheduledTasks()         tâches et exécutions ; null : pas encore lues
// - subscribeScheduledTasks(f)  appelé à chaque changement
// - isRunConversation(id)       conversation de l'exécution engagée (jamais en veille, pas de
//                               notification de fin de tour : c'est l'app qui l'a lancée)
// - isTaskConversation(id)      même une fois l'exécution finie (jamais de correction automatique)
// - useScheduledTasks()         tâches et exécutions (composants React) ; null : pas encore lues
//
// Si la lecture échoue, rien n'est enregistré : le fichier garde son contenu, et le prochain
// appel relit.

import { useSyncExternalStore } from "react";
import { api } from "../../api";
import { afterRestart, isEngaged, pruneRuns, reduceRuns, type Run, type RunEvent } from "./runs";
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

const isReport = (x: Run["report"] | null) => !!x && typeof x.text === "string" && Array.isArray(x.warnings);

const isRun = (x: Run | null) =>
  !!x && typeof x.id === "string" && typeof x.taskId === "string" && !!x.status && Array.isArray(x.projects) && (x.report === undefined || isReport(x.report));

/** Contenu du fichier ; ce qui n'a pas la forme attendue est ignoré. */
function parse(raw: unknown): ScheduledTasks {
  const { tasks, runs } = (raw && typeof raw === "object" ? raw : {}) as Partial<ScheduledTasks>;
  return {
    tasks: Array.isArray(tasks) ? tasks.filter(isTask) : [],
    runs: pruneRuns(afterRestart(Array.isArray(runs) ? runs.filter(isRun) : [], Date.now())),
  };
}

export function loadScheduledTasks(): Promise<void> {
  loading ??= api.scheduledTasksLoad().then(
    (raw) => {
      set(parse(raw));
      // Exécution interrompue par la fermeture de l'app : son échec est daté de ce lancement, pas du suivant.
      const saved = (raw as Partial<ScheduledTasks> | null)?.runs;
      if (Array.isArray(saved) && saved.some((r) => isRun(r) && isEngaged(r))) save().catch(() => {});
    },
    (e) => {
      loading = null;
      throw e;
    },
  );
  return loading;
}

/** Enregistre l'état actuel. Rejetée si l'enregistrement échoue. */
function save(): Promise<void> {
  const snapshot = state;
  const saved = saving.then(() => api.scheduledTasksSave(snapshot));
  saving = saved.catch(() => {});
  return saved;
}

/** Rejetée si la lecture ou l'enregistrement échoue. Rien n'est écrit si `change` ne change rien. */
export async function updateData(change: (data: ScheduledTasks) => ScheduledTasks): Promise<void> {
  await loadScheduledTasks();
  const prev = state!;
  const next = change(prev);
  if (next.tasks === prev.tasks && next.runs === prev.runs) return;
  set(next);
  await save();
}

export const updateScheduledTasks = (change: (tasks: ScheduledTask[]) => ScheduledTask[]): Promise<void> =>
  updateData((data) => ({ ...data, tasks: change(data.tasks) }));

export const updateRuns = (change: (runs: Run[]) => Run[]): Promise<void> => updateData((data) => ({ ...data, runs: change(data.runs) }));

/** `applied` : la transition s'appliquait ; `saved` : rejetée si l'enregistrement échoue. */
export function dispatchRun(id: string, ev: RunEvent): { applied: boolean; saved: Promise<void> } {
  const runs = state ? reduceRuns(state.runs, id, ev) : null;
  if (!state || !runs || runs === state.runs) return { applied: false, saved: Promise.resolve() };
  set({ ...state, runs: pruneRuns(runs) });
  const saved = save();
  saved.catch((e) => console.warn("[ClaudeManager] Tâches planifiées non enregistrées", e));
  return { applied: true, saved };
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

export function subscribeScheduledTasks(f: () => void): () => void {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

export const getScheduledTasks = () => state;

export const isRunConversation = (sessionId: string) => !!state?.runs.some((r) => r.sessionId === sessionId && isEngaged(r));

export const isTaskConversation = (sessionId: string) => !!state?.runs.some((r) => r.sessionId === sessionId);

export function useScheduledTasks(): ScheduledTasks | null {
  return useSyncExternalStore(subscribeScheduledTasks, getScheduledTasks);
}

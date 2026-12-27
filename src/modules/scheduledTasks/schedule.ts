// Échéances des tâches planifiées (spec, « Échéances ») : calculs purs, l'heure est toujours
// reçue en paramètre.
//
// - nextDue(frequency, after)        prochaine échéance, strictement après `after`
// - lastDue(frequency, after, now)   dernière échéance passée depuis `after` (rattrapage)
// - saveTask(prev, next, now)        tâche à enregistrer, sans rattrapage si elle est nouvelle,
//                                    réactivée, ou si sa fréquence change
// - skipDue(tasks, until)            tâches où les échéances passées sont ignorées (module réactivé)
// - takeDue(tasks, runs, now)        échéances à lancer, et tâches où elles sont notées traitées
//
// Chaque jour concerné a exactement une échéance, calculée par `Date` en heure locale. Au
// passage à l'heure d'été, une heure qui n'existe pas (2 h 30) est décalée d'une heure (3 h 30) ;
// au passage à l'heure d'hiver, une heure qui existe deux fois ne compte que la première.

import type { Frequency, ScheduledTask } from "./task";
import { isTaskActive, type Run } from "./runs";

/** Écart maximal, en jours, entre deux échéances (un jour du mois). */
const MAX_GAP_DAYS = 31;

/** Échéance du jour situé `offset` jours après celui de `from`, ou null si ce jour n'en a pas. */
function dueOnDay(f: Frequency, from: Date, offset: number): number | null {
  const [y, m, d] = [from.getFullYear(), from.getMonth(), from.getDate() + offset];
  const due = new Date(y, m, d, f.hour, f.minute);
  // Midi : ce jour-là existe toujours, quel que soit le changement d'heure.
  const day = new Date(y, m, d, 12);
  if (f.kind === "weekly" && !f.days.includes(day.getDay())) return null;
  if (f.kind === "monthly") {
    const lastDay = new Date(day.getFullYear(), day.getMonth() + 1, 0, 12).getDate();
    if (day.getDate() !== Math.min(f.day, lastDay)) return null;
  }
  return due.getTime();
}

/** null : aucune échéance possible (aucun jour de la semaine choisi). */
export function nextDue(f: Frequency, after: number): number | null {
  const from = new Date(after);
  for (let i = 0; i <= MAX_GAP_DAYS; i++) {
    const due = dueOnDay(f, from, i);
    if (due !== null && due > after) return due;
  }
  return null;
}

/** La plus récente échéance dans `]after, now]` : quel que soit le nombre d'échéances manquées, une seule compte. */
export function lastDue(f: Frequency, after: number, now: number): number | null {
  const from = new Date(now);
  for (let i = 0; i <= MAX_GAP_DAYS; i++) {
    const due = dueOnDay(f, from, -i);
    if (due !== null && due <= now) return due > after ? due : null;
  }
  return null;
}

function sameFrequency(a: Frequency, b: Frequency): boolean {
  if (a.hour !== b.hour || a.minute !== b.minute) return false;
  if (a.kind === "weekly" && b.kind === "weekly") {
    const [da, db] = [new Set(a.days), new Set(b.days)];
    return da.size === db.size && [...da].every((d) => db.has(d));
  }
  if (a.kind === "monthly" && b.kind === "monthly") return a.day === b.day;
  return a.kind === b.kind;
}

/** `prev` : la tâche avant modification, null à la création. */
export function saveTask(prev: ScheduledTask | null, next: ScheduledTask, now: number): ScheduledTask {
  const restart = !prev || (next.enabled && !prev.enabled) || !sameFrequency(prev.frequency, next.frequency);
  return { ...next, handledUntil: restart ? now : prev.handledUntil };
}

/** Aucun rattrapage des échéances jusqu'à `until`. Même tableau si rien ne change. */
export const skipDue = (tasks: ScheduledTask[], until: number): ScheduledTask[] =>
  tasks.some((x) => x.handledUntil < until) ? tasks.map((x) => (x.handledUntil < until ? { ...x, handledUntil: until } : x)) : tasks;

interface DueTask {
  task: ScheduledTask;
  /** Heure prévue (ms). */
  scheduledFor: number;
}

/**
 * Échéances à lancer, de la plus ancienne à la plus récente. `tasks` est à enregistrer **avant**
 * de les lancer, pour ne jamais lancer deux fois. L'échéance d'une tâche qui tourne ou attend
 * déjà est notée traitée sans être lancée. Même tableau `tasks` si rien ne change.
 */
export function takeDue(tasks: ScheduledTask[], runs: Run[], now: number): { tasks: ScheduledTask[]; due: DueTask[] } {
  const due: DueTask[] = [];
  let changed = false;
  const next = tasks.map((task) => {
    const at = task.enabled ? lastDue(task.frequency, task.handledUntil, now) : null;
    if (at === null) return task;
    changed = true;
    const handled = { ...task, handledUntil: at };
    if (!isTaskActive(runs, task.id)) due.push({ task: handled, scheduledFor: at });
    return handled;
  });
  due.sort((a, b) => a.scheduledFor - b.scheduledFor);
  return { tasks: changed ? next : tasks, due };
}

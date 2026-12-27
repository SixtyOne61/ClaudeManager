// Définition d'une tâche planifiée (voir .scratch/taches-planifiees/spec.md, GLOSSARY.md
// « Tâche planifiée » et ADR 0016) : types et règles de validité, sans React, ni disque, ni
// appel à l'app.
//
// - actionAllowed(action, vcs)     l'action est-elle possible sur un projet ?
// - globalAllowed(action)          le compte rendu global est-il possible avec cette action ?
// - validFrequency(f)            heure et jours possibles
// - taskProblems(task, vcsOf)      ce qui empêche d'enregistrer ou de lancer la tâche
// - withoutProject(tasks, key)     tâches après la suppression d'un projet de l'app
//
// Échéances : schedule.ts. Exécutions et comptes rendus : runs.ts.

import type { VcsKind } from "../../api";

/** *Rapport*, *Modifier le code* ou *Nettoyer sur place*. */
export type TaskAction = "report" | "editCode" | "cleanInPlace";

/** Heure locale (0-23, 0-59). */
interface TimeOfDay {
  hour: number;
  minute: number;
}

export type Frequency =
  | ({ kind: "daily" } & TimeOfDay)
  /** `days` : jours de la semaine comme `Date.getDay()` (0 = dimanche). */
  | ({ kind: "weekly"; days: number[] } & TimeOfDay)
  /** `day` : 1 à 31 ; absent du mois, il devient le dernier jour du mois. */
  | ({ kind: "monthly"; day: number } & TimeOfDay);

/** Valeurs de `claude --permission-mode`. */
export type PermissionMode = "auto" | "manual" | "acceptEdits" | "plan" | "dontAsk" | "bypassPermissions";

export interface ScheduledTask {
  id: string;
  name: string;
  /** Prompt envoyé à Claude. */
  prompt: string;
  /** Clés des projets. */
  projects: string[];
  action: TaskAction;
  /** Un compte rendu par projet, ou un seul pour tous. */
  reportScope: "perProject" | "global";
  frequency: Frequency;
  permissionMode: PermissionMode;
  enabled: boolean;
  /**
   * Les échéances jusqu'à cet instant (ms, compris) sont traitées : lancées, ignorées, ou
   * antérieures à la création, à la réactivation ou au changement de fréquence.
   */
  handledUntil: number;
}

export type TaskProblem =
  | { code: "noName" }
  | { code: "noPrompt" }
  | { code: "noProject" }
  | { code: "badFrequency" }
  | { code: "globalNeedsReport" }
  /** `projects` : projets cochés qui ne sont pas en git. */
  | { code: "needsGit"; projects: string[] };

/** *Modifier le code* et *Nettoyer sur place* : git seulement (`null` : gestion de versions inconnue, refusé). */
export const actionAllowed = (action: TaskAction, vcs: VcsKind | null) => action === "report" || vcs === "git";

export const globalAllowed = (action: TaskAction) => action === "report";

const isInt = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

export function validFrequency(f: Frequency): boolean {
  if (!isInt(f.hour, 0, 23) || !isInt(f.minute, 0, 59)) return false;
  switch (f.kind) {
    case "daily":
      return true;
    case "weekly":
      return f.days.length > 0 && f.days.every((d) => isInt(d, 0, 6));
    case "monthly":
      return isInt(f.day, 1, 31);
  }
}

/** Liste vide : la tâche est valide. */
export function taskProblems(task: ScheduledTask, vcsOf: (project: string) => VcsKind | null): TaskProblem[] {
  const problems: TaskProblem[] = [];
  if (!task.name.trim()) problems.push({ code: "noName" });
  if (!task.prompt.trim()) problems.push({ code: "noPrompt" });
  if (task.projects.length === 0) problems.push({ code: "noProject" });
  if (!validFrequency(task.frequency)) problems.push({ code: "badFrequency" });
  if (task.reportScope === "global" && !globalAllowed(task.action)) problems.push({ code: "globalNeedsReport" });
  const refused = task.projects.filter((p) => !actionAllowed(task.action, vcsOf(p)));
  if (refused.length > 0) problems.push({ code: "needsGit", projects: refused });
  return problems;
}

/** Une tâche qui n'a plus de projet devient inactive. Même tableau si aucune n'a ce projet. */
export function withoutProject(tasks: ScheduledTask[], project: string): ScheduledTask[] {
  if (!tasks.some((x) => x.projects.includes(project))) return tasks;
  return tasks.map((x) => {
    if (!x.projects.includes(project)) return x;
    const projects = x.projects.filter((p) => p !== project);
    return { ...x, projects, enabled: x.enabled && projects.length > 0 };
  });
}

// Modèles proposés à la création d'une tâche (spec, « Définir une tâche ») : ils préremplissent
// le formulaire, où tout reste modifiable. Les projets ne sont jamais cochés d'avance. Nom et
// consigne sont dans la langue de l'app : l'utilisateur les relit avant d'enregistrer.

import type { MessageKey } from "../../i18n";
import type { ScheduledTask } from "./task";

export interface TaskTemplate extends Pick<ScheduledTask, "action" | "reportScope" | "frequency"> {
  id: string;
  name: MessageKey;
  prompt: MessageKey;
}

export const TEMPLATES: TaskTemplate[] = [
  {
    id: "unusedCode",
    name: "scheduledTasks.template.unusedCode.name",
    prompt: "scheduledTasks.template.unusedCode.prompt",
    action: "editCode",
    reportScope: "perProject",
    frequency: { kind: "monthly", day: 1, hour: 9, minute: 0 },
  },
  {
    id: "unusedFiles",
    name: "scheduledTasks.template.unusedFiles.name",
    prompt: "scheduledTasks.template.unusedFiles.prompt",
    action: "editCode",
    reportScope: "perProject",
    frequency: { kind: "monthly", day: 1, hour: 9, minute: 0 },
  },
  {
    id: "cleanData",
    name: "scheduledTasks.template.cleanData.name",
    prompt: "scheduledTasks.template.cleanData.prompt",
    action: "cleanInPlace",
    reportScope: "perProject",
    frequency: { kind: "monthly", day: 1, hour: 9, minute: 0 },
  },
  {
    // Vendredi en fin de journée : la semaine de travail est faite.
    id: "weekSummary",
    name: "scheduledTasks.template.weekSummary.name",
    prompt: "scheduledTasks.template.weekSummary.prompt",
    action: "report",
    reportScope: "global",
    frequency: { kind: "weekly", days: [5], hour: 17, minute: 0 },
  },
];

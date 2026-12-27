// Textes des tâches planifiées : fréquence, échéance, états, problèmes, modes de permission.

import { locale, t, type MessageKey } from "../../i18n";
import type { FailReason, ReportWarning, RunStatus } from "./runs";
import type { Frequency, PermissionMode, TaskAction, TaskProblem } from "./task";

export const ACTIONS: { id: TaskAction; label: MessageKey; hint: MessageKey }[] = [
  { id: "report", label: "scheduledTasks.action.report", hint: "scheduledTasks.action.report.hint" },
  { id: "editCode", label: "scheduledTasks.action.editCode", hint: "scheduledTasks.action.editCode.hint" },
  { id: "cleanInPlace", label: "scheduledTasks.action.cleanInPlace", hint: "scheduledTasks.action.cleanInPlace.hint" },
];

/** Mêmes noms que sous la zone de saisie (`manual` y est « Normal »). */
export const PERMISSION_MODES: { id: PermissionMode; label: MessageKey; hint: MessageKey }[] = [
  { id: "auto", label: "conversation.footer.mode.auto", hint: "conversation.footer.mode.auto.hint" },
  { id: "manual", label: "conversation.footer.mode.default", hint: "conversation.footer.mode.default.hint" },
  { id: "acceptEdits", label: "conversation.footer.mode.acceptEdits", hint: "conversation.footer.mode.acceptEdits.hint" },
  { id: "plan", label: "conversation.footer.mode.plan", hint: "conversation.footer.mode.plan.hint" },
  { id: "dontAsk", label: "conversation.footer.mode.dontAsk", hint: "conversation.footer.mode.dontAsk.hint" },
  { id: "bypassPermissions", label: "conversation.footer.mode.bypassPermissions", hint: "conversation.footer.mode.bypassPermissions.hint" },
];

const STATUS_LABEL: Record<Exclude<RunStatus["kind"], "waitingLimit">, MessageKey> = {
  waiting: "scheduledTasks.status.waiting",
  running: "scheduledTasks.status.running",
  waitingUser: "scheduledTasks.status.waitingUser",
  done: "scheduledTasks.status.done",
  failed: "scheduledTasks.status.failed",
  skipped: "scheduledTasks.status.skipped",
};

/** `held` : attend la fin des conversations en cours du projet. */
export function statusText(s: RunStatus, held: boolean): string {
  if (s.kind === "waitingLimit") return t(s.known ? "scheduledTasks.status.waitingLimit" : "scheduledTasks.status.retryLimit", { time: dueText(s.until) });
  return t(held ? "scheduledTasks.status.held" : STATUS_LABEL[s.kind]);
}

/** Du lundi au dimanche, en valeurs de `Date.getDay()`. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];

/** Nom court d'un jour (0 = dimanche). Le 7 janvier 2024 est un dimanche. */
export const dayName = (day: number) => new Intl.DateTimeFormat(locale(), { weekday: "short" }).format(new Date(2024, 0, 7 + day, 12));

export function frequencyText(f: Frequency): string {
  const time = new Intl.DateTimeFormat(locale(), { timeStyle: "short" }).format(new Date(2024, 0, 7, f.hour, f.minute));
  switch (f.kind) {
    case "daily":
      return t("scheduledTasks.frequency.dailyAt", { time });
    case "weekly":
      return t("scheduledTasks.frequency.weeklyAt", { days: WEEK.filter((d) => f.days.includes(d)).map(dayName).join(", "), time });
    case "monthly":
      return t("scheduledTasks.frequency.monthlyAt", { day: f.day, time });
  }
}

export const dueText = (at: number) =>
  new Intl.DateTimeFormat(locale(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(at));

/** Date dans le nom de la conversation d'une exécution. */
export const runDate = (at: number) => new Intl.DateTimeFormat(locale(), { dateStyle: "medium" }).format(new Date(at));

export function failText(r: FailReason): string {
  switch (r.code) {
    case "folderMissing":
      return t("scheduledTasks.fail.folderMissing");
    case "launchFailed":
      return t("scheduledTasks.fail.launchFailed", { error: r.error });
    case "commitFailed":
      return t("scheduledTasks.fail.commitFailed", { error: r.error });
    case "turnError":
      return t("scheduledTasks.fail.turnError");
    case "noReport":
      return t("scheduledTasks.fail.noReport");
    case "closed":
      return t("scheduledTasks.fail.closed");
    case "stopped":
      return t("scheduledTasks.fail.stopped");
    case "appClosed":
      return t("scheduledTasks.fail.appClosed");
  }
}

/** Raison d'un échec ou d'une exécution sautée ; null dans les autres états. */
export function reasonText(s: RunStatus): string | null {
  if (s.kind === "failed") return failText(s.reason);
  if (s.kind === "skipped") return t("scheduledTasks.skip.branchPending", { branch: s.reason.branch });
  return null;
}

const WARNING_TEXT: Record<ReportWarning["code"], MessageKey> = {
  filesChanged: "scheduledTasks.warning.filesChanged",
  folderMissing: "scheduledTasks.warning.folderMissing",
  notCompared: "scheduledTasks.warning.notCompared",
};

export const warningText = (w: ReportWarning, projectName: (key: string) => string): string => t(WARNING_TEXT[w.code], { project: projectName(w.project) });

export function problemText(p: TaskProblem, projectName: (key: string) => string): string {
  switch (p.code) {
    case "noName":
      return t("scheduledTasks.problem.noName");
    case "noPrompt":
      return t("scheduledTasks.problem.noPrompt");
    case "noProject":
      return t("scheduledTasks.problem.noProject");
    case "badFrequency":
      return t("scheduledTasks.problem.badFrequency");
    case "globalNeedsReport":
      return t("scheduledTasks.problem.globalNeedsReport");
    case "needsGit":
      return t("scheduledTasks.problem.needsGit", { projects: p.projects.map(projectName).join(", ") });
  }
}

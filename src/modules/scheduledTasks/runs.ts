// Exécutions des tâches planifiées et leurs comptes rendus (spec, « Déroulement d'une
// exécution » et « Le compte rendu ») : transitions pures, sans React ni appel à l'app.
//
// - newRuns(task, scheduledFor, now, newId)   exécutions à ajouter : une par projet, ou une seule (global)
// - isTaskActive(runs, taskId)                la tâche tourne ou attend déjà
// - shownRun(runs, taskId)                  exécution qui représente la tâche dans la liste
// - activeRuns(runs, taskId)                ce que « Arrêter » arrête depuis la tâche
// - isEngaged(run)                          démarrée et pas finie
// - nextRun(runs, held)                       prochaine exécution à démarrer, null si une autre est engagée
// - reduceRuns(runs, id, event)               transitions
// - afterRestart(runs, now)                   l'app a redémarré
// - isUnread, unreadCount, markRead           comptes rendus non lus
// - filterRuns(runs, filter)                  de la plus récente à la plus ancienne, par tâche et projet
// - conversationOf(run, exists)               conversation à reprendre, si elle existe encore
// - hasLiveWorktree(run)                      son worktree existe encore
// - isBranchPending(run)                      sa branche reste à traiter ou à jeter
// - removeRun(runs, id)                       « Supprimer » (jamais une exécution qui attend, tourne,
//                                             ou dont la branche n'est pas traitée)
// - pruneRuns(runs)                           garde les derniers comptes rendus
//
// `runs` va de la plus ancienne à la plus récente. Une seule exécution est engagée à la fois,
// toutes tâches confondues : celle qui attend une réponse ou la limite retient les suivantes.

import type { TaskWorktree } from "../../api";
import type { ScheduledTask, TaskAction } from "./task";

export type FailReason =
  | { code: "folderMissing" }
  | { code: "launchFailed"; error: string }
  | { code: "commitFailed"; error: string }
  /** Le tour de Claude a fini sur une erreur. */
  | { code: "turnError" }
  /** Le tour a fini sans message de Claude à enregistrer. */
  | { code: "noReport" }
  /** Conversation fermée pendant l'exécution. */
  | { code: "closed" }
  /** Arrêtée par l'utilisateur. */
  | { code: "stopped" }
  /** App fermée pendant l'exécution. */
  | { code: "appClosed" };

/** La branche de l'exécution précédente n'est pas encore traitée. */
type SkipReason = { code: "branchPending"; branch: string };

export type RunStatus =
  | { kind: "waiting" }
  | { kind: "running" }
  /** *Attend ta réponse* : permission, question, ou écran non reconnu. */
  | { kind: "waitingUser" }
  /** `until` : heure de reprise (ms) ; `known` : remise à zéro connue (sinon nouvel essai). */
  | { kind: "waitingLimit"; until: number; known: boolean }
  | { kind: "done" }
  | { kind: "failed"; reason: FailReason }
  | { kind: "skipped"; reason: SkipReason };

/** Fichiers changés alors que l'action ne devait pas y toucher (état git avant / après). */
export type ReportWarning =
  | { code: "filesChanged"; project: string; files: string[] }
  /** Compte rendu global : dossier introuvable au départ, les autres projets ont été lus. */
  | { code: "folderMissing"; project: string }
  /** L'état git n'a pas pu être lu, au départ ou à la fin. */
  | { code: "notCompared"; project: string };

interface Report {
  /** Dernier message de Claude, tel quel. */
  text: string;
  /** *Modifier le code* : hash du commit (null : rien à commiter). */
  commit?: string | null;
  warnings: ReportWarning[];
}

/**
 * - `open` : l'exécution tourne, ou a échoué sans qu'on sache encore ce qu'il contient ;
 * - `unchanged` : aucun changement, rien à traiter (retiré à l'exécution suivante de la tâche sur ce
 *   projet, ou avec le compte rendu) ;
 * - `pending` : branche à traiter ou à jeter ;
 * - `treated`, `discarded` : worktree retiré, sans et avec sa branche.
 */
type WorktreeState = "open" | "unchanged" | "pending" | "treated" | "discarded";

export type RunWorktree = TaskWorktree & { state: WorktreeState };

export interface Run {
  id: string;
  taskId: string;
  /** Nom et action au moment de l'exécution : la tâche peut changer ou être supprimée ensuite. */
  taskName: string;
  action: TaskAction;
  /** Un seul projet, ou tous ceux de la tâche si `global`. */
  projects: string[];
  global: boolean;
  /** Heure prévue (ms) ; null : « Lancer maintenant ». */
  scheduledFor: number | null;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  /** Conversation de l'exécution, dès sa création. */
  sessionId?: string;
  status: RunStatus;
  /** *Modifier le code* : dès sa création. */
  worktree?: RunWorktree;
  /** Présent quand l'exécution est *Terminée*. */
  report?: Report;
  /** Compte rendu ouvert par l'utilisateur. */
  read?: true;
}

export type RunEvent =
  /** À enregistrer **avant** de lancer la conversation, pour ne jamais lancer deux fois. */
  | { type: "start"; now: number }
  /** Démarrée trop tôt, conversation pas encore lancée : elle attend de nouveau. */
  | { type: "hold" }
  | { type: "worktree"; worktree: TaskWorktree }
  | { type: "launched"; sessionId: string }
  | { type: "needsUser" }
  /** La conversation travaille de nouveau. */
  | { type: "working" }
  /** Limite atteinte, ou encore atteinte au moment de reprendre. */
  | { type: "rateLimited"; until: number; known: boolean }
  | { type: "finish"; report: Report; now: number }
  | { type: "fail"; reason: FailReason; now: number }
  | { type: "skip"; reason: SkipReason; now: number }
  /** État du worktree d'une exécution finie. */
  | { type: "worktreeState"; state: WorktreeState };

export function newRuns(task: ScheduledTask, scheduledFor: number | null, now: number, newId: () => string): Run[] {
  const global = task.reportScope === "global";
  const groups = global ? (task.projects.length > 0 ? [task.projects] : []) : task.projects.map((p) => [p]);
  return groups.map((projects) => ({
    id: newId(),
    taskId: task.id,
    taskName: task.name,
    action: task.action,
    projects: [...projects],
    global,
    scheduledFor,
    createdAt: now,
    status: { kind: "waiting" },
  }));
}

/** Démarrée et pas finie : elle retient toutes les autres. */
export const isEngaged = (r: Run) => r.status.kind === "running" || r.status.kind === "waitingUser" || r.status.kind === "waitingLimit";

/** Exécutions de la tâche qui tournent ou attendent : une par projet, sauf compte rendu global. */
export const activeRuns = (runs: Run[], taskId: string): Run[] => runs.filter((r) => r.taskId === taskId && (r.status.kind === "waiting" || isEngaged(r)));

export const isTaskActive = (runs: Run[], taskId: string) => activeRuns(runs, taskId).length > 0;

/**
 * Celle qui tourne, sinon la prochaine à démarrer. Rien en cours : la dernière du dernier passage
 * (exécutions ajoutées ensemble, une par projet), ou la première qui a échoué ou a été sautée, pour
 * qu'elle ne soit pas cachée par la réussite des projets suivants.
 */
export function shownRun(runs: Run[], taskId: string): Run | undefined {
  const active = activeRuns(runs, taskId);
  if (active.length > 0) return active.find(isEngaged) ?? active[0];
  const own = runs.filter((r) => r.taskId === taskId);
  const last = own[own.length - 1];
  return own.find((r) => r.createdAt === last.createdAt && r.status.kind !== "done") ?? last;
}

/** `held` : exécutions qui ne peuvent pas encore partir ; les suivantes passent devant. */
export function nextRun(runs: Run[], held: (r: Run) => boolean = () => false): Run | null {
  if (runs.some(isEngaged)) return null;
  return runs.find((r) => r.status.kind === "waiting" && !held(r)) ?? null;
}

export const hasLiveWorktree = (r: Run): r is Run & { worktree: RunWorktree } => !!r.worktree && r.worktree.state !== "treated" && r.worktree.state !== "discarded";

export const isBranchPending = (r: Run) => r.worktree?.state === "pending";

/** Même objet si l'événement ne s'applique pas à l'état de l'exécution. */
function reduce(r: Run, ev: RunEvent): Run {
  const waiting = r.status.kind === "waiting";
  const engaged = isEngaged(r);
  switch (ev.type) {
    case "start":
      return waiting ? { ...r, status: { kind: "running" }, startedAt: ev.now } : r;
    case "hold": {
      if (!engaged || r.sessionId) return r;
      const { startedAt: _, ...rest } = r;
      return { ...rest, status: { kind: "waiting" } };
    }
    case "worktree":
      return engaged ? { ...r, worktree: { ...ev.worktree, state: "open" } } : r;
    case "launched":
      return engaged ? { ...r, sessionId: ev.sessionId } : r;
    case "needsUser":
      return engaged && r.status.kind !== "waitingUser" ? { ...r, status: { kind: "waitingUser" } } : r;
    case "working":
      return engaged && r.status.kind !== "running" ? { ...r, status: { kind: "running" } } : r;
    case "rateLimited":
      return engaged ? { ...r, status: { kind: "waitingLimit", until: ev.until, known: ev.known } } : r;
    case "finish":
      // Aussi depuis une attente : le retour au travail peut passer inaperçu avant la fin du tour.
      return engaged
        ? {
            ...r,
            status: { kind: "done" },
            report: ev.report,
            endedAt: ev.now,
            ...(r.worktree ? { worktree: { ...r.worktree, state: ev.report.commit ? "pending" : "unchanged" } } : {}),
          }
        : r;
    case "fail":
      return waiting || engaged ? { ...r, status: { kind: "failed", reason: ev.reason }, endedAt: ev.now } : r;
    case "skip":
      // Aussi après le démarrage : la branche précédente est examinée à ce moment-là.
      return waiting || engaged ? { ...r, status: { kind: "skipped", reason: ev.reason }, endedAt: ev.now } : r;
    case "worktreeState":
      return !waiting && !engaged && hasLiveWorktree(r) && r.worktree.state !== ev.state ? { ...r, worktree: { ...r.worktree, state: ev.state } } : r;
  }
}

/** Même tableau si rien ne change. `start` est refusé tant qu'une autre exécution est engagée. */
export function reduceRuns(runs: Run[], id: string, ev: RunEvent): Run[] {
  const run = runs.find((r) => r.id === id);
  if (!run || (ev.type === "start" && runs.some(isEngaged))) return runs;
  const next = reduce(run, ev);
  return next === run ? runs : runs.map((r) => (r === run ? next : r));
}

/**
 * L'exécution engagée à la fermeture de l'app est *Échouée* et ne repart pas seule. Celles qui
 * attendaient leur tour n'ont rien lancé : elles attendent toujours.
 */
export function afterRestart(runs: Run[], now: number): Run[] {
  return runs.reduce((all, r) => (isEngaged(r) ? reduceRuns(all, r.id, { type: "fail", reason: { code: "appClosed" }, now }) : all), runs);
}

const isEnded = (r: Run) => r.status.kind !== "waiting" && !isEngaged(r);

/** Seul un compte rendu se lit : un échec ou une exécution sautée n'est jamais « non lu ». */
export const isUnread = (r: Run) => !!r.report && !r.read;

export const unreadCount = (runs: Run[]) => runs.filter(isUnread).length;

/** Même tableau si le compte rendu est déjà lu, ou n'existe pas. */
export const markRead = (runs: Run[], id: string): Run[] =>
  runs.some((r) => r.id === id && isUnread(r)) ? runs.map((r) => (r.id === id ? { ...r, read: true } : r)) : runs;

/** null : toutes les tâches, tous les projets. */
export interface RunFilter {
  taskId: string | null;
  project: string | null;
}

export const filterRuns = (runs: Run[], { taskId, project }: RunFilter): Run[] =>
  runs.filter((r) => (taskId === null || r.taskId === taskId) && (project === null || r.projects.includes(project))).reverse();

/** Conversation que « Discuter » reprend ; null : jamais créée, supprimée depuis, ou son worktree a été retiré. */
export const conversationOf = (r: Run, exists: (sessionId: string) => boolean): string | null =>
  r.sessionId && exists(r.sessionId) && (!r.worktree || hasLiveWorktree(r)) ? r.sessionId : null;

/** Même tableau si l'exécution n'est pas finie, n'existe pas, ou si son worktree existe encore. */
export const removeRun = (runs: Run[], id: string): Run[] => (runs.some((r) => r.id === id && isEnded(r) && !hasLiveWorktree(r)) ? runs.filter((r) => r.id !== id) : runs);

const KEPT_RUNS = 200;

/**
 * Garde les 200 derniers comptes rendus et, à part, les 200 dernières exécutions finies sans
 * compte rendu : une série d'échecs n'efface aucun compte rendu. Celles dont le worktree existe encore
 * restent toujours, en plus. Même tableau si rien n'est à retirer.
 */
export function pruneRuns(runs: Run[]): Run[] {
  const ended = runs.filter((r) => isEnded(r) && !hasLiveWorktree(r));
  const old = [ended.filter((r) => r.report), ended.filter((r) => !r.report)].flatMap((list) => list.slice(0, -KEPT_RUNS));
  if (old.length === 0) return runs;
  const dropped = new Set(old);
  return runs.filter((r) => !dropped.has(r));
}

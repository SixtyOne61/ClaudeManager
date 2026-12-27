// Exécution des tâches planifiées (spec, « Déroulement d'une exécution », et ADR 0016).
//
// Un compte rendu par projet : une exécution par projet, l'une après l'autre ; l'échec de l'une
// n'arrête pas les suivantes. Un seul, global : une exécution pour tous, dans une conversation hors
// projet qui accède à leurs dossiers (`--add-dir`) ; un dossier introuvable devient un avertissement.
//
// *Modifier le code* : la conversation tourne dans un worktree créé par l'app (voir
// src-tauri/src/vcs/worktree.rs). À la fin, l'app commite sur sa branche, sans pousser ; commit
// refusé → *Échouée*, travail conservé. La branche reste à traiter ou à jeter par l'utilisateur, et
// l'exécution suivante de la tâche sur ce projet est *Sautée* d'ici là. Sans aucun changement, rien
// n'est à traiter : le worktree reste pour « Discuter », jusqu'à cette exécution suivante.
//
// *Nettoyer sur place* : dans le dossier du projet, une fois qu'aucune de ses conversations n'est *en
// cours* ni n'attend une tâche de fond (`isHeld`) ; d'ici là, les exécutions suivantes passent devant.
// La Corbeille et ce qu'il faut épargner sont une consigne (prompt.ts) : seuls les fichiers suivis par
// git sont vérifiés à la fin.
//
// Tourne au niveau de l'app, vue Tâches planifiées ouverte ou non :
// - les échéances sont vérifiées au démarrage, à chaque minute et à la sortie de veille
//   (`checkDue`) : elles sont notées traitées, et leurs exécutions ajoutées *En attente*, d'un seul
//   enregistrement. App fermée entre les deux étapes : l'exécution attend toujours, ou est
//   *Échouée* si elle avait démarré ; jamais lancée deux fois ;
// - la prochaine exécution *En attente* démarre dès qu'aucune autre n'est engagée (`driveRuns`) ; son
//   démarrage est enregistré avant le lancement de la conversation ;
// - l'état de sa conversation est suivi (`onActivity`) : permission, question ou interruption →
//   *Attend ta réponse*, levée quand elle retravaille ; fin de tour sans tâche de fond → compte
//   rendu enregistré, terminal fermé ; erreur ou conversation fermée → *Échouée* ;
// - limite d'utilisation : *Attente de la limite*, puis reprise commune avec la file du Chantier
//   (src/limitResume.ts) ; limite encore atteinte → nouvelle attente, menu non reconnu → *Attend ta
//   réponse*, sans rien taper ;
// - l'ordinateur reste éveillé pendant une exécution, sauf quand elle attend l'utilisateur (comme
//   une file en pause).
//
// Module désactivé : aucune échéance n'est traitée, et celles qui sont passées entre-temps sont
// ignorées à sa réactivation.
//
// L'app ne répond jamais à une permission ni à une question.
//
// Notification système pour un compte rendu prêt, un échec (sauf « Arrêter »), l'attente de la limite
// et son menu non reconnu. Une permission ou une question est signalée par l'état de la
// conversation, comme pour toute autre (voir src/notify.ts).
//
// - startRunner(host)   démarre le suivi ; renvoie l'arrêt
// - checkDue()          à appeler aussi quand le module est activé ou désactivé
// - canRun(task)        la tâche peut-elle se lancer ?
// - isHeld(run)         attend la fin des conversations en cours du projet (*Nettoyer sur place*)
// - runNow(task)        ajoute l'exécution, sans toucher à l'échéance suivante
// - stopRun(id)         « Arrêter » (la confirmation est demandée par la vue)
// - stopTask(taskId)    « Arrêter » depuis la tâche : aussi ses projets qui attendent leur tour
// - checkWorktree(run)  relit si le worktree d'une exécution finie contient du travail
// - closeBranch(run, d) « Branche traitée », ou « Jeter » (`d` ; la vue demande confirmation)
// - deleteRun(run)      « Supprimer » un compte rendu, avec son worktree s'il est resté sans changement

import { activityDisplay, awaitsBackground, getActivity, onActivityChange, type Activity } from "../../activity";
import { api, errorMessage, isUiError, type Config, type GitState, type WorktreeInfo } from "../../api";
import { readWithRetry } from "../../async";
import { t } from "../../i18n";
import { createLimitTimers, resumeLimited } from "../../limitResume";
import { notifySystem } from "../../notify";
import { isTerminalRunning, type NewSessionOptions } from "../../pty";
import { createFollower, TURN_SETTLE_MS } from "../../unattended";
import { limitResumeAt, limitWait } from "../../usageLimit";
import { isMac, newId } from "../../util";
import { dueText, failText, runDate } from "./labels";
import { REPORT_DENIED_TOOLS, RESUME_RUN_MESSAGE, cleanPrompt, editPrompt, reportPrompt } from "./prompt";
import { activeRuns, hasLiveWorktree, isBranchPending, isEngaged, isTaskActive, newRuns, nextRun, removeRun, type FailReason, type ReportWarning, type Run } from "./runs";
import { skipDue, takeDue } from "./schedule";
import { dispatchRun, getScheduledTasks, loadScheduledTasks, subscribeScheduledTasks, updateData, updateRuns } from "./store";
import { globalAllowed, type ScheduledTask } from "./task";

/** Ce que l'app fournit au suivi des exécutions. */
export interface RunHost {
  /** Module activé : sinon, rien ne démarre. */
  enabled: () => boolean;
  config: () => Config | null;
  projectName: (key: string) => string;
  /** Dossier du projet (null : inconnu). */
  projectPath: (key: string) => string | null;
  /** Entrée « Hors projet » (dossier créé au lancement s'il manque). */
  noProject: () => { key: string; path: string } | null;
  /** Conversations ouvertes dans l'app, en veille comprise, avec leur projet (null : inconnu). */
  openConversations: () => { sessionId: string; project: string | null }[];
  /**
   * Lance la conversation sans afficher son onglet et lui envoie `prompt`. `started` reçoit son
   * identifiant dès sa création ; renvoie null une fois le message envoyé, sinon l'erreur.
   * `inWorktree` : worktree existant où elle tourne (`path` est son dossier).
   */
  launch: (key: string, path: string, prompt: string, options: NewSessionOptions & { inWorktree?: WorktreeInfo }, started: (sessionId: string) => void) => Promise<string | null>;
  /** Ferme le terminal et l'onglet de la conversation, sans confirmation. */
  close: (sessionId: string) => void;
}

let host: RunHost | null = null;
const follower = createFollower();
/** Relevé de l'horloge. Un PC en veille arrête les minuteries : au réveil, la minute a changé, et la vérification part au premier relevé. */
const CLOCK_MS = 10_000;
const minuteOf = (at: number) => Math.floor(at / 60_000);
/** Minute de la dernière vérification des échéances. */
let checkedMinute = 0;
/** Module activé, au dernier relevé. */
let wasEnabled = false;
/** Module réactivé à cet instant : les échéances d'avant restent à ignorer (null : c'est fait). */
let skipUntil: number | null = null;
/** L'ordinateur est tenu éveillé. */
let awake = false;

/** Projet d'une exécution : son dossier, et son état git au départ (null : pas en git, ou pas lu). */
interface StartedProject {
  key: string;
  path: string;
  git: GitState | null;
}

/** Exécution engagée : dossier de sa conversation, projets lus, et avertissements connus dès le départ. */
const started = new Map<string, { cwd: string; projects: StartedProject[]; warnings: ReportWarning[] }>();

const engagedRun = (id: string): Run | undefined => getScheduledTasks()?.runs.find((r) => r.id === id && isEngaged(r));

const projectNames = (run: Run) => run.projects.map((key) => host?.projectName(key) ?? key).join(", ");

const notify = (run: Run, body: string) => notifySystem(host?.config() ?? null, run.taskName, body);

function fail(id: string, reason: FailReason): boolean {
  const { applied } = dispatchRun(id, { type: "fail", reason, now: Date.now() });
  const run = getScheduledTasks()?.runs.find((r) => r.id === id);
  // Le temps que la conversation s'arrête.
  if (applied && run?.worktree) setTimeout(() => void settleWorktrees(), TURN_SETTLE_MS);
  if (applied && run && reason.code !== "stopped") notify(run, t("scheduledTasks.notify.failed", { projects: projectNames(run), reason: failText(reason) }));
  return applied;
}

export const canRun = (task: ScheduledTask) => (task.reportScope === "perProject" || globalAllowed(task.action)) && task.projects.length > 0;

const isCleanWaiting = (r: Run) => r.action === "cleanInPlace" && r.status.kind === "waiting";

/** Une conversation d'un projet de l'exécution travaille, ou attend une tâche de fond (un build). */
const isProjectBusy = (run: Run): boolean =>
  !!host?.openConversations().some(({ sessionId, project }) => {
    const activity = getActivity(sessionId);
    return project !== null && run.projects.includes(project) && (activityDisplay(activity) === "running" || awaitsBackground(activity));
  });

/** Un build peut tourner dans le projet : son `target` ne doit pas être vidé. */
export const isHeld = (run: Run): boolean => isCleanWaiting(run) && isProjectBusy(run);

/** Rejetée si l'enregistrement échoue. Sans effet si la tâche tourne ou attend déjà. */
export const runNow = (task: ScheduledTask): Promise<void> =>
  updateRuns((runs) => (canRun(task) && !isTaskActive(runs, task.id) ? [...runs, ...newRuns(task, null, Date.now(), newId)] : runs));

export function stopRun(id: string) {
  const sessionId = getScheduledTasks()?.runs.find((r) => r.id === id)?.sessionId;
  if (fail(id, { code: "stopped" }) && sessionId) host?.close(sessionId);
}

/** Celles qui attendent d'abord : aucune ne démarre quand celle qui tourne s'arrête. */
export function stopTask(taskId: string) {
  const active = activeRuns(getScheduledTasks()?.runs ?? [], taskId);
  for (const r of [...active.filter((x) => !isEngaged(x)), ...active.filter(isEngaged)]) stopRun(r.id);
}

/**
 * Lance les échéances arrivées ou manquées. Celle d'une tâche qui ne peut pas se lancer (`canRun`)
 * est notée traitée sans rien lancer : elle ne serait pas rattrapée des semaines plus tard.
 */
export async function checkDue(): Promise<void> {
  const enabled = !!host?.enabled();
  if (enabled && !wasEnabled) skipUntil = Date.now();
  wasEnabled = enabled;
  if (!enabled) return;
  checkedMinute = minuteOf(Date.now());
  try {
    await updateData((data) => {
      if (!host?.enabled()) return data; // désactivé pendant la lecture
      const now = Date.now();
      const { tasks, due } = takeDue(skipUntil === null ? data.tasks : skipDue(data.tasks, skipUntil), data.runs, now);
      skipUntil = null;
      const added = due.filter((d) => canRun(d.task)).flatMap((d) => newRuns(d.task, d.scheduledFor, now, newId));
      return { tasks, runs: added.length > 0 ? [...data.runs, ...added] : data.runs };
    });
  } catch (e) {
    // Lecture impossible : nouvel essai à la minute suivante. Enregistrement impossible : le
    // démarrage de l'exécution, qui enregistre tout, échouera aussi et rien ne sera lancé.
    warnNotSaved(e);
  }
  driveRuns();
}

/** Démarre la prochaine exécution en attente, si rien ne la retient. */
function driveRuns() {
  const data = getScheduledTasks();
  if (!data || !host?.enabled()) return;
  const taskOf = (r: Run) => data.tasks.find((x) => x.id === r.taskId);
  // Tâche supprimée avant le départ, ou désactivée : l'accord pour ses échéances est retiré (ADR
  // 0016), « Lancer maintenant » reste valable. Rien n'a été lancé, il n'y a rien à raconter.
  const revoked = (r: Run) => r.status.kind === "waiting" && (r.scheduledFor === null ? !taskOf(r) : !taskOf(r)?.enabled);
  // Le changement rappelle `driveRuns`.
  if (data.runs.some(revoked)) return void updateRuns((runs) => runs.filter((r) => !revoked(r))).catch(warnNotSaved);
  const run = nextRun(data.runs, isHeld);
  const task = run && taskOf(run);
  if (!run || !task) return;
  const { applied, saved } = dispatchRun(run.id, { type: "start", now: Date.now() });
  if (applied) void start(run, task, saved);
}

/** Projets dont le dossier existe, avec leur état git ; `unread` : ceux dont il n'a pas pu être lu. */
async function openProjects(keys: string[]) {
  const found: StartedProject[] = [];
  const missing: string[] = [];
  const unread: { project: string; error: string }[] = [];
  for (const key of keys) {
    const path = host?.projectPath(key);
    if (!path) {
      missing.push(key);
      continue;
    }
    try {
      found.push({ key, path, git: await api.scheduledGitState(path) });
    } catch (e) {
      if (isUiError(e, "pty.folderMissing")) missing.push(key);
      else {
        found.push({ key, path, git: null });
        unread.push({ project: key, error: errorMessage(e) });
      }
    }
  }
  return { found, missing, unread };
}

async function start(run: Run, task: ScheduledTask, saved: Promise<void>) {
  try {
    await saved;
  } catch (e) {
    // Sans trace du démarrage, l'app pourrait la lancer une seconde fois.
    fail(run.id, { code: "launchFailed", error: errorMessage(e) });
    return;
  }
  const prepare = { report: prepareReport, editCode: prepareEdit, cleanInPlace: prepareClean }[run.action];
  const ready = await prepare(run, task);
  if (!host || !ready) return;
  started.set(run.id, { cwd: ready.cwd, projects: ready.projects, warnings: ready.warnings });
  const options = { name: `${run.taskName} · ${runDate(Date.now())}`, permissionMode: task.permissionMode, ...ready.options };
  const error = await host.launch(ready.key, ready.cwd, ready.prompt, options, (sessionId) => void dispatchRun(run.id, { type: "launched", sessionId }));
  // L'onglet reste ouvert : il montre pourquoi Claude n'a pas démarré (question de confiance…).
  if (error !== null) fail(run.id, { code: "launchFailed", error });
}

/** Conversation à lancer. */
interface Ready {
  /** Projet où la ranger. */
  key: string;
  cwd: string;
  prompt: string;
  options: Partial<Parameters<RunHost["launch"]>[3]>;
  /** Projets dont l'état git est comparé à la fin. */
  projects: StartedProject[];
  warnings: ReportWarning[];
}

/** null : exécution arrêtée entre-temps, ou *Échouée*. */
async function prepareReport(run: Run, task: ScheduledTask): Promise<Ready | null> {
  const failed = (reason: FailReason) => {
    fail(run.id, reason);
    return null;
  };
  const { found, missing, unread } = await openProjects(run.projects);
  if (!host || !engagedRun(run.id)) return null;
  if (found.length === 0) return failed({ code: "folderMissing" });
  // Un seul projet : sans son état git, rien ne dirait s'il a été modifié. Global : les autres comptent.
  if (!run.global && unread.length > 0) return failed({ code: "launchFailed", error: unread[0].error });
  const place = run.global ? host.noProject() : found[0];
  if (!place) return failed({ code: "folderMissing" });
  const warnings: ReportWarning[] = [
    ...missing.map((project) => ({ code: "folderMissing" as const, project })),
    ...unread.map(({ project }) => ({ code: "notCompared" as const, project })),
  ];
  const { projectName } = host;
  const prompt = run.global
    ? reportPrompt(task, { found: found.map((p) => ({ name: projectName(p.key), path: p.path })), missing: missing.map(projectName) })
    : reportPrompt(task);
  const options = { disallowedTools: REPORT_DENIED_TOOLS, ...(run.global ? { addDirs: found.map((p) => p.path) } : {}) };
  return { key: place.key, cwd: place.path, prompt, options, projects: found, warnings };
}

/** null : exécution arrêtée entre-temps, *Échouée*, ou de nouveau *En attente*. */
async function prepareClean(run: Run, task: ScheduledTask): Promise<Ready | null> {
  const failed = (reason: FailReason) => {
    fail(run.id, reason);
    return null;
  };
  const [key] = run.projects;
  const { found, unread } = await openProjects(run.projects);
  if (!host || !engagedRun(run.id)) return null;
  if (found.length === 0) return failed({ code: "folderMissing" });
  const [project] = found;
  // Sans état git, rien ne dirait si un fichier suivi a été supprimé.
  if (unread.length > 0) return failed({ code: "launchFailed", error: unread[0].error });
  if (!project.git) return failed({ code: "launchFailed", error: t("error.scheduledTasks.notGit", { path: project.path }) });
  try {
    const setup = await api.scheduledCleanSetup(key);
    if (!host || !engagedRun(run.id)) return null;
    // Une conversation a pu se mettre au travail pendant ces lectures.
    if (isProjectBusy(run)) {
      dispatchRun(run.id, { type: "hold" });
      return null;
    }
    const open = [...new Set([...host.openConversations().map((c) => c.sessionId), ...setup.open])];
    const worktrees = (getScheduledTasks()?.runs ?? []).filter(hasLiveWorktree).filter((r) => r.projects.includes(key)).map((r) => r.worktree.path);
    return { key, cwd: project.path, prompt: cleanPrompt(task, { ...setup, open, path: project.path, worktrees }, isMac), options: {}, projects: found, warnings: [] };
  } catch (e) {
    return failed({ code: "launchFailed", error: errorMessage(e) });
  }
}

/** Nom du worktree, dont vient celui de la branche : « menage-2026-12-27-1a2b ». */
function worktreeName(run: Run): string {
  const slug = run.taskName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 30)
    .replace(/^-+|-+$/g, "");
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
  return `${slug || "tache"}-${day}-${newId().slice(0, 4)}`;
}

/**
 * Branche d'une exécution précédente de la même tâche sur ce projet, pas encore traitée. Les
 * worktrees restés sans changement sont retirés, sauf si leur conversation est ouverte.
 */
async function pendingBranch(run: Run): Promise<string | null> {
  const before = (getScheduledTasks()?.runs ?? []).filter((r) => r.id !== run.id && r.taskId === run.taskId && r.projects[0] === run.projects[0]).filter(hasLiveWorktree);
  // Seulement ceux qui viennent d'être relus sans changement : l'état enregistré peut être périmé, et
  // un worktree illisible peut contenir du travail.
  const unchanged: Run[] = [];
  for (const r of before) {
    // Relu : l'utilisateur a pu y travailler depuis, par « Discuter ».
    const state = await checkWorktree(r);
    if (state === "pending") return r.worktree.branch;
    if (state === "unchanged") unchanged.push(r);
  }
  for (const r of unchanged) {
    if (r.sessionId && isTerminalRunning(r.sessionId)) continue;
    // Impossible à retirer : nouvel essai à l'exécution suivante.
    await dropUnchanged(r.id).catch((e) => console.warn("[ClaudeManager] Worktree non retiré", e));
  }
  return null;
}

/** null : exécution arrêtée entre-temps, *Échouée* ou *Sautée*. */
async function prepareEdit(run: Run, task: ScheduledTask): Promise<Ready | null> {
  const [key] = run.projects;
  const path = host?.projectPath(key);
  if (!path) {
    fail(run.id, { code: "folderMissing" });
    return null;
  }
  const branch = await pendingBranch(run);
  if (!engagedRun(run.id)) return null;
  if (branch !== null) {
    dispatchRun(run.id, { type: "skip", reason: { code: "branchPending", branch }, now: Date.now() });
    return null;
  }
  try {
    const worktree = await api.scheduledWorktreeCreate(path, worktreeName(run));
    if (!dispatchRun(run.id, { type: "worktree", worktree }).applied) {
      await api.scheduledWorktreeRemove(worktree, true);
      return null;
    }
    const inWorktree = { name: worktree.name, path: worktree.path, exists: true };
    return { key, cwd: worktree.cwd, prompt: editPrompt(task, worktree), options: { inWorktree }, projects: [], warnings: [] };
  } catch (e) {
    fail(run.id, isUiError(e, "pty.folderMissing") ? { code: "folderMissing" } : { code: "launchFailed", error: errorMessage(e) });
    return null;
  }
}

const findRun = (id: string) => getScheduledTasks()?.runs.find((r) => r.id === id);

/** Renvoie l'état du worktree, relu s'il n'est pas déjà à traiter ; null : illisible, ou rien à relire. */
export async function checkWorktree({ id }: Run) {
  const run = findRun(id);
  if (!run || isEngaged(run) || !hasLiveWorktree(run)) return null;
  if (isBranchPending(run)) return "pending";
  const work = await api.scheduledWorktreeHasWork(run.worktree).catch(() => null);
  if (work === null) return null;
  const state = work ? "pending" : "unchanged";
  dispatchRun(id, { type: "worktreeState", state });
  return state;
}

/** Exécutions échouées ou interrompues : leur worktree contient-il du travail ? */
async function settleWorktrees() {
  for (const r of getScheduledTasks()?.runs ?? []) if (r.worktree?.state === "open") await checkWorktree(r);
}

/** Retire le worktree s'il n'a aucun changement. Rejetée si c'est impossible. */
async function dropUnchanged(id: string) {
  const run = findRun(id);
  if (!run || !hasLiveWorktree(run) || run.worktree.state !== "unchanged") return;
  await api.scheduledWorktreeRemove(run.worktree, true);
  await dispatchRun(id, { type: "worktreeState", state: "discarded" }).saved;
}

/** Windows ne supprime pas le dossier d'un programme en cours. */
function checkClosed(run: Run) {
  if (run.sessionId && isTerminalRunning(run.sessionId)) throw new Error(t("scheduledTasks.branch.conversationOpen"));
}

/** `discard` : la branche et tout son travail sont supprimés. Rejetée si c'est refusé ; rien n'a alors changé d'état. */
export async function closeBranch({ id }: Run, discard: boolean): Promise<void> {
  const run = findRun(id);
  if (!run || isEngaged(run) || !hasLiveWorktree(run)) return;
  checkClosed(run);
  await api.scheduledWorktreeRemove(run.worktree, discard);
  await dispatchRun(id, { type: "worktreeState", state: discard ? "discarded" : "treated" }).saved;
}

/** Rejetée si la branche reste à traiter. */
export async function deleteRun({ id }: Run): Promise<void> {
  const run = findRun(id);
  if (run && hasLiveWorktree(run)) {
    checkClosed(run);
    // Illisible : à l'utilisateur de décider, par « Branche traitée » ou « Jeter ».
    if ((await checkWorktree(run)) !== "unchanged") {
      dispatchRun(id, { type: "worktreeState", state: "pending" });
      throw new Error(t("scheduledTasks.reports.deletePending"));
    }
    await dropUnchanged(id);
  }
  await updateRuns((runs) => removeRun(runs, id));
}

/** L'agent a fini son tour et n'attend rien. */
const isOver = (a: Activity | null) => a?.state === "waiting" && a.kind === "turn" && a.event !== "Interrupt" && !awaitsBackground(a);

/** `trackedOnly` : un nettoyage peut supprimer des fichiers que git ne suit pas. */
async function gitWarnings(projects: StartedProject[], trackedOnly: boolean): Promise<ReportWarning[]> {
  const warnings: ReportWarning[] = [];
  for (const { key: project, git } of projects) {
    if (!git) continue;
    try {
      const files = await api.scheduledGitChanges(git, trackedOnly);
      if (files.length > 0) warnings.push({ code: "filesChanged", project, files });
    } catch {
      warnings.push({ code: "notCompared", project });
    }
  }
  return warnings;
}

/** Fins de tour traitées l'une après l'autre : un commit peut durer (hooks du dépôt). */
let finishing: Promise<void> = Promise.resolve();
const finish = (run: Run, sessionId: string) => (finishing = finishing.then(() => finishTurn(run.id, sessionId)));

/** Fin de l'exécution : commit s'il y a un worktree, compte rendu, puis terminal fermé. */
async function finishTurn(id: string, sessionId: string) {
  const run = engagedRun(id);
  if (run) await conclude(run, sessionId);
}

async function conclude(run: Run, sessionId: string) {
  const over = () => !!engagedRun(run.id) && isOver(getActivity(sessionId));
  const from = started.get(run.id);
  if (!over() || !from) return;
  // Avant le compte rendu : même sans lui, le travail est sur la branche.
  let commit: string | null | undefined;
  if (run.worktree) {
    try {
      commit = await api.scheduledWorktreeCommit(run.worktree, `${run.taskName}\n\nTâche planifiée de Claude Manager, ${runDate(run.startedAt ?? Date.now())}`);
    } catch (e) {
      if (fail(run.id, { code: "commitFailed", error: errorMessage(e) })) host?.close(sessionId);
      return;
    }
  }
  const text = await readWithRetry(() => api.scheduledReport(sessionId, from.cwd), Boolean, sessionId).catch(() => null);
  const warnings = [...from.warnings, ...(await gitWarnings(from.projects, run.action === "cleanInPlace"))];
  // Elle retravaille, ou a été arrêtée ou fermée : traité ailleurs.
  if (!over()) return;
  if (text) {
    dispatchRun(run.id, { type: "finish", report: { text, warnings, ...(commit === undefined ? {} : { commit }) }, now: Date.now() });
    notify(run, t("scheduledTasks.notify.done", { projects: projectNames(run) }));
  } else fail(run.id, { code: "noReport" });
  host?.close(sessionId);
}

/** La conversation vient de s'arrêter sur la limite d'utilisation. */
async function rateLimited(id: string, sessionId: string) {
  const limits = await api.usageLimits().catch(() => null);
  // Repartie, fermée ou arrêtée pendant le relevé.
  const a = getActivity(sessionId);
  if (!host || a?.kind !== "error" || a.detail !== "rate_limit") return;
  const now = Date.now();
  const wait = limitWait(limitResumeAt(limits, now), now);
  const { applied } = dispatchRun(id, { type: "rateLimited", ...wait });
  const run = findRun(id);
  if (applied && run) notify(run, t("scheduledTasks.notify.waitingLimit", { projects: projectNames(run), time: dueText(wait.until) }));
}

const limitTimers = createLimitTimers((id) => void resumeRun(id));

/** Heure de reprise atteinte : relance la conversation de l'exécution, et elle seule. */
async function resumeRun(id: string) {
  const run = findRun(id);
  if (run?.status.kind !== "waitingLimit" || !run.sessionId) return;
  const res = await resumeLimited(run.sessionId, RESUME_RUN_MESSAGE, () => !!host && findRun(id)?.status.kind === "waitingLimit");
  switch (res.kind) {
    case "sent":
      return void dispatchRun(id, { type: "working" });
    case "closed":
      return void fail(id, { code: "closed" });
    case "retry":
      return void dispatchRun(id, { type: "rateLimited", until: res.until, known: res.known });
    case "menuUnknown":
      if (dispatchRun(id, { type: "needsUser" }).applied) notify(run, t("scheduledTasks.notify.limitMenu", { projects: projectNames(run) }));
  }
}

function onActivity(sessionId: string, next: Activity | null) {
  const run = getScheduledTasks()?.runs.find((r) => r.sessionId === sessionId && isEngaged(r));
  if (!run) return;
  const needsUser = () => void dispatchRun(run.id, { type: "needsUser" });
  if (next?.state === "waiting" && next.kind === "turn") {
    // Rappel d'inactivité : le tour a fini avant (compte rendu, erreur ou interruption déjà traités).
    if (next.event === "Notification") return;
    if (next.event === "Interrupt") {
      follower.cancelTurn(sessionId);
      return needsUser();
    }
    if (!isOver(next)) return; // une tâche de fond le relancera
  }
  follower.react(sessionId, next, {
    working: () => void dispatchRun(run.id, { type: "working" }),
    turnEnded: () => void finish(run, sessionId),
    rateLimited: () => void rateLimited(run.id, sessionId),
    turnError: () => {
      if (fail(run.id, { code: "turnError" })) host?.close(sessionId);
    },
    waitingUser: needsUser,
    closed: () => void fail(run.id, { code: "closed" }),
  });
}

const warnNotSaved = (e: unknown) => console.warn("[ClaudeManager] Tâches planifiées non enregistrées", e);

function holdAwake(on: boolean) {
  if (on === awake) return;
  awake = on;
  api.keepAwake("scheduledTasks", on).catch(() => {});
}

export function startRunner(h: RunHost): () => void {
  host = h;
  // Ouverture de l'app : les échéances manquées sont rattrapées, sauf si le module est désactivé.
  wasEnabled = h.enabled();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const driveSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(driveRuns, 0);
  };
  const onChange = () => {
    for (const id of started.keys()) if (!engagedRun(id)) started.delete(id);
    const runs = getScheduledTasks()?.runs ?? [];
    holdAwake(runs.some((r) => r.status.kind === "running" || r.status.kind === "waitingLimit"));
    limitTimers.sync(new Map(runs.flatMap((r) => (r.status.kind === "waitingLimit" ? [[r.id, r.status.until] as const] : []))));
    driveSoon();
  };
  const offStore = subscribeScheduledTasks(onChange);
  const offActivity = onActivityChange((sessionId, _prev, next) => {
    onActivity(sessionId, next);
    // La dernière conversation en cours du projet a peut-être fini.
    if (getScheduledTasks()?.runs.some(isCleanWaiting)) driveSoon();
  });
  // Illisible : la vue le signale et propose de réessayer.
  loadScheduledTasks().then(
    () => {
      onChange();
      void settleWorktrees();
    },
    () => {},
  );
  void checkDue();
  const clock = setInterval(() => {
    if (minuteOf(Date.now()) !== checkedMinute) void checkDue();
  }, CLOCK_MS);
  return () => {
    clearInterval(clock);
    offStore();
    offActivity();
    clearTimeout(timer);
    follower.stop();
    limitTimers.stop();
    holdAwake(false);
    host = null;
  };
}

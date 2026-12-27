// Exécution des tâches planifiées (spec, « Déroulement d'une exécution », et ADR 0016). Pour
// l'instant : *Rapport* sur un seul projet (voir `canRun`).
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
// - limite d'utilisation : *Attend ta réponse*, l'utilisateur relance (reprise seule : ticket 10) ;
// - l'ordinateur reste éveillé pendant une exécution, sauf quand elle attend l'utilisateur (comme
//   une file en pause).
//
// Module désactivé : aucune échéance n'est traitée, et celles qui sont passées entre-temps sont
// ignorées à sa réactivation.
//
// L'app ne répond jamais à une permission ni à une question.
//
// Notification système pour un compte rendu prêt et pour un échec (sauf « Arrêter »). Une attente
// est signalée par l'état de la conversation, comme pour toute autre (voir src/notify.ts).
//
// - startRunner(host)   démarre le suivi ; renvoie l'arrêt
// - checkDue()          à appeler aussi quand le module est activé ou désactivé
// - canRun(task)        la tâche est-elle déjà prise en charge ?
// - runNow(task)        ajoute l'exécution, sans toucher à l'échéance suivante
// - stopRun(id)         « Arrêter » (la confirmation est demandée par la vue)

import { awaitsBackground, getActivity, onActivityChange, type Activity } from "../../activity";
import { api, errorMessage, isUiError, type Config, type GitState } from "../../api";
import { readWithRetry } from "../../async";
import { t } from "../../i18n";
import { notifySystem } from "../../notify";
import type { NewSessionOptions } from "../../pty";
import { createFollower } from "../../unattended";
import { newId } from "../../util";
import { failText, runDate } from "./labels";
import { REPORT_DENIED_TOOLS, reportPrompt } from "./prompt";
import { isEngaged, isTaskActive, newRuns, nextRun, type FailReason, type ReportWarning, type Run } from "./runs";
import { skipDue, takeDue } from "./schedule";
import { dispatchRun, getScheduledTasks, loadScheduledTasks, subscribeScheduledTasks, updateData, updateRuns } from "./store";
import type { ScheduledTask } from "./task";

/** Ce que l'app fournit au suivi des exécutions. */
export interface RunHost {
  /** Module activé : sinon, rien ne démarre. */
  enabled: () => boolean;
  config: () => Config | null;
  projectName: (key: string) => string;
  /** Dossier du projet (null : inconnu). */
  projectPath: (key: string) => string | null;
  /**
   * Lance la conversation sans afficher son onglet et lui envoie `prompt`. `started` reçoit son
   * identifiant dès sa création ; renvoie null une fois le message envoyé, sinon l'erreur.
   */
  launch: (key: string, path: string, prompt: string, options: NewSessionOptions, started: (sessionId: string) => void) => Promise<string | null>;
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

/** Exécution engagée : dossier de son projet, et son état git au départ (null : pas en git). */
const started = new Map<string, { path: string; git: GitState | null }>();

const engagedRun = (id: string): Run | undefined => getScheduledTasks()?.runs.find((r) => r.id === id && isEngaged(r));

const projectNames = (run: Run) => run.projects.map((key) => host?.projectName(key) ?? key).join(", ");

const notify = (run: Run, body: string) => notifySystem(host?.config() ?? null, run.taskName, body);

function fail(id: string, reason: FailReason): boolean {
  const { applied } = dispatchRun(id, { type: "fail", reason, now: Date.now() });
  const run = getScheduledTasks()?.runs.find((r) => r.id === id);
  if (applied && run && reason.code !== "stopped") notify(run, t("scheduledTasks.notify.failed", { projects: projectNames(run), reason: failText(reason) }));
  return applied;
}

export const canRun = (task: ScheduledTask) => task.action === "report" && task.reportScope === "perProject" && task.projects.length === 1;

/** Rejetée si l'enregistrement échoue. Sans effet si la tâche tourne ou attend déjà. */
export const runNow = (task: ScheduledTask): Promise<void> =>
  updateRuns((runs) => (canRun(task) && !isTaskActive(runs, task.id) ? [...runs, ...newRuns(task, null, Date.now(), newId)] : runs));

export function stopRun(id: string) {
  const sessionId = getScheduledTasks()?.runs.find((r) => r.id === id)?.sessionId;
  if (fail(id, { code: "stopped" }) && sessionId) host?.close(sessionId);
}

/**
 * Lance les échéances arrivées ou manquées. Celle d'une tâche pas encore prise en charge (`canRun`)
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
  const run = nextRun(data.runs);
  const task = run && taskOf(run);
  if (!run || !task) return;
  const { applied, saved } = dispatchRun(run.id, { type: "start", now: Date.now() });
  if (applied) void start(run, task, saved);
}

async function start(run: Run, task: ScheduledTask, saved: Promise<void>) {
  try {
    await saved;
  } catch (e) {
    // Sans trace du démarrage, l'app pourrait la lancer une seconde fois.
    fail(run.id, { code: "launchFailed", error: errorMessage(e) });
    return;
  }
  const [project] = run.projects;
  const path = host?.projectPath(project);
  if (!path) return void fail(run.id, { code: "folderMissing" });
  let git: GitState | null;
  try {
    git = await api.scheduledGitState(path);
  } catch (e) {
    fail(run.id, isUiError(e, "pty.folderMissing") ? { code: "folderMissing" } : { code: "launchFailed", error: errorMessage(e) });
    return;
  }
  if (!host || !engagedRun(run.id)) return; // arrêtée entre-temps
  started.set(run.id, { path, git });
  const options: NewSessionOptions = {
    name: `${run.taskName} · ${runDate(Date.now())}`,
    permissionMode: task.permissionMode,
    disallowedTools: REPORT_DENIED_TOOLS,
  };
  const error = await host.launch(project, path, reportPrompt(task), options, (sessionId) => void dispatchRun(run.id, { type: "launched", sessionId }));
  // L'onglet reste ouvert : il montre pourquoi Claude n'a pas démarré (question de confiance…).
  if (error !== null) fail(run.id, { code: "launchFailed", error });
}

/** L'agent a fini son tour et n'attend rien. */
const isOver = (a: Activity | null) => a?.state === "waiting" && a.kind === "turn" && a.event !== "Interrupt" && !awaitsBackground(a);

async function gitWarnings(run: Run): Promise<ReportWarning[]> {
  const git = started.get(run.id)?.git;
  if (!git) return [];
  const [project] = run.projects;
  try {
    const files = await api.scheduledGitChanges(git);
    return files.length > 0 ? [{ code: "filesChanged", project, files }] : [];
  } catch {
    return [{ code: "notCompared", project }];
  }
}

/** Fin de l'exécution : compte rendu, puis terminal fermé. */
async function finish(run: Run, sessionId: string) {
  const over = () => !!engagedRun(run.id) && isOver(getActivity(sessionId));
  const path = started.get(run.id)?.path;
  if (!over() || path === undefined) return;
  const text = await readWithRetry(() => api.scheduledReport(sessionId, path), Boolean, sessionId).catch(() => null);
  const warnings = await gitWarnings(run);
  // Elle retravaille, ou a été arrêtée ou fermée : traité ailleurs.
  if (!over()) return;
  if (text) {
    dispatchRun(run.id, { type: "finish", report: { text, warnings }, now: Date.now() });
    notify(run, t("scheduledTasks.notify.done", { projects: projectNames(run) }));
  } else fail(run.id, { code: "noReport" });
  host?.close(sessionId);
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
    rateLimited: needsUser,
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
  const onChange = () => {
    for (const id of started.keys()) if (!engagedRun(id)) started.delete(id);
    holdAwake(!!getScheduledTasks()?.runs.some((r) => r.status.kind === "running" || r.status.kind === "waitingLimit"));
    clearTimeout(timer);
    timer = setTimeout(driveRuns, 0);
  };
  const offStore = subscribeScheduledTasks(onChange);
  const offActivity = onActivityChange((sessionId, _prev, next) => onActivity(sessionId, next));
  // Illisible : la vue le signale et propose de réessayer.
  loadScheduledTasks().then(onChange, () => {});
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
    holdAwake(false);
    host = null;
  };
}

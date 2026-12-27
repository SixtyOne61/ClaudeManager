// Vue « Tâches planifiées » (barre latérale, palette) : liste des tâches, avec leur création,
// leur modification, leur activation, leur suppression, « Lancer maintenant » et « Arrêter » ;
// comptes rendus des exécutions (ReportsList.tsx).

import { useEffect, useState } from "react";
import { CalendarClock, Pencil, Play, Plus, Square, Trash2 } from "lucide-react";
import { useActivities } from "../../activity";
import type { Config, ProjectInfo } from "../../api";
import { confirmWarning } from "../../confirm";
import { projectLabel, relativeDate } from "../../format";
import { t } from "../../i18n";
import { toast } from "../../toasts";
import { dueText, frequencyText, problemText, reasonText, statusText } from "./labels";
import { ReportsList } from "./ReportsList";
import { canRun, isHeld, runNow, stopRun, stopTask } from "./runner";
import { activeRuns, shownRun, type Run } from "./runs";
import { nextDue } from "./schedule";
import { loadScheduledTasks, setTaskEnabled, storeTask, updateScheduledTasks, useScheduledTasks } from "./store";
import { taskProblems, type ScheduledTask } from "./task";
import { TaskForm } from "./TaskForm";
import { UnreadReports } from "./UnreadReports";
import { projectVcs } from "./vcs";

interface Props {
  config: Config;
  projects: Map<string, ProjectInfo>;
  /** La conversation est encore là (dans un projet ou dans les archives). */
  conversationExists: (sessionId: string) => boolean;
  onOpenConversation: (sessionId: string) => void;
  onOpenChanges: (sessionId: string, cwd: string, title: string) => void;
  onError: (e: unknown) => void;
}

export function ScheduledTasksView({ config, projects, conversationExists, onOpenConversation, onOpenChanges, onError }: Props) {
  const data = useScheduledTasks();
  // Une exécution peut attendre la fin des conversations d'un projet (`isHeld`).
  useActivities();
  const [failed, setFailed] = useState(false);
  const [part, setPart] = useState<"tasks" | "reports">("tasks");
  /** Formulaire ouvert (`task` null : nouvelle tâche). */
  const [form, setForm] = useState<{ task: ScheduledTask | null } | null>(null);
  // Prochaines échéances et dates relatives tenues à jour.
  const [now, setNow] = useState(Date.now);

  const load = () => {
    setFailed(false);
    loadScheduledTasks().catch((e) => {
      setFailed(true);
      onError(e);
    });
  };
  useEffect(load, []);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const label = (key: string) => projectLabel(key, projects.get(key)?.path, config);

  /** Une tâche devenue invalide (projet qui n'est plus en git…) ne s'active pas. */
  const toggle = async (task: ScheduledTask) => {
    if (!task.enabled) {
      const kinds = new Map(await Promise.all(task.projects.map(async (k) => [k, await projectVcs(projects.get(k))] as const)));
      const problems = taskProblems(task, (k) => kinds.get(k) ?? null);
      if (problems.length > 0) return toast(problems.map((p) => problemText(p, label)).join("\n"), true);
    }
    await setTaskEnabled(task.id, !task.enabled);
    setNow(Date.now());
  };

  const remove = async (task: ScheduledTask) => {
    const ok = await confirmWarning(t("scheduledTasks.delete.confirm", { name: task.name }), t("scheduledTasks.delete.title"), t("common.delete"));
    if (ok) await updateScheduledTasks((tasks) => tasks.filter((x) => x.id !== task.id));
  };

  const stop = async (run: Run) => {
    const ok = await confirmWarning(t("scheduledTasks.stop.confirm", { name: run.taskName }), t("scheduledTasks.stop.title"), t("scheduledTasks.row.stop"));
    if (ok) stopRun(run.id);
  };

  /** Depuis la tâche : tous ses projets, y compris ceux qui attendent leur tour. */
  const stopAll = async (task: ScheduledTask, count: number) => {
    const text = t(count > 1 ? "scheduledTasks.stop.confirmAll" : "scheduledTasks.stop.confirm", { name: task.name, count });
    if (await confirmWarning(text, t("scheduledTasks.stop.title"), t("scheduledTasks.row.stop"))) stopTask(task.id);
  };

  return (
    <main className="main">
      <header className="project-header">
        <div className="project-title">
          <h2>{t("scheduledTasks.view.title")}</h2>
          <span className="usage-actions">
            <button className="btn small primary task-new" onClick={() => setForm({ task: null })} disabled={!data}>
              <Plus size={14} /> {t("scheduledTasks.view.new")}
            </button>
          </span>
        </div>
        <p className="muted">{t("scheduledTasks.view.intro")}</p>
        <div className="task-parts" role="tablist">
          {(["tasks", "reports"] as const).map((id) => (
            <button key={id} role="tab" aria-selected={part === id} className={"sidebar-view" + (part === id ? " active" : "")} onClick={() => setPart(id)}>
              {t(id === "tasks" ? "scheduledTasks.view.tasks" : "scheduledTasks.view.reports")} {id === "reports" && <UnreadReports />}
            </button>
          ))}
        </div>
      </header>
      <div className="session-list">
        {!data ? (
          <div className="empty">
            {t(failed ? "scheduledTasks.view.loadFailed" : "scheduledTasks.view.loading")}{" "}
            {failed && (
              <button className="btn small" onClick={load}>
                {t("scheduledTasks.view.retry")}
              </button>
            )}
          </div>
        ) : part === "reports" ? (
          <ReportsList
            runs={data.runs}
            now={now}
            projectName={label}
            conversationExists={conversationExists}
            onOpenConversation={onOpenConversation}
            onOpenChanges={onOpenChanges}
            onStop={(run) => void stop(run).catch(onError)}
            onError={onError}
          />
        ) : data.tasks.length === 0 ? (
          <div className="empty">{t("scheduledTasks.view.empty")}</div>
        ) : (
          data.tasks.map((task) => (
            <TaskRow
              key={task.id}
              task={task}
              run={shownRun(data.runs, task.id)}
              activeCount={activeRuns(data.runs, task.id).length}
              projectName={label}
              now={now}
              projectNames={task.projects.map(label).join(", ")}
              onToggle={() => void toggle(task).catch(onError)}
              onRun={() => void runNow(task).catch(onError)}
              onStop={(count) => void stopAll(task, count).catch(onError)}
              onEdit={() => setForm({ task })}
              onDelete={() => void remove(task).catch(onError)}
            />
          ))
        )}
      </div>
      {form && (
        <TaskForm
          config={config}
          projects={projects}
          task={form.task}
          onClose={() => setForm(null)}
          onSubmit={(task) => {
            setForm(null);
            setNow(Date.now());
            storeTask(task).catch(onError);
          }}
        />
      )}
    </main>
  );
}

function TaskRow(props: {
  task: ScheduledTask;
  /** Exécution qui la représente (voir `shownRun`). */
  run: Run | undefined;
  /** Exécutions qui tournent ou attendent. */
  activeCount: number;
  now: number;
  projectName: (key: string) => string;
  projectNames: string;
  onToggle: () => void;
  onRun: () => void;
  onStop: (count: number) => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { task, run, activeCount, now } = props;
  const due = task.enabled ? nextDue(task.frequency, now) : null;
  const noProject = task.projects.length === 0;
  const active = activeCount > 0;
  const reason = run ? reasonText(run.status) : null;
  // Une exécution par projet : dire lequel.
  const one = run && !run.global && task.projects.length > 1 ? props.projectName(run.projects[0]) : null;
  const failure = reason && one ? t("scheduledTasks.row.ofProject", { project: one, text: reason }) : reason;
  const status = run ? statusText(run.status, isHeld(run)) : "";
  return (
    <div className={"task-row" + (task.enabled ? "" : " off")}>
      <label
        className="task-switch"
        title={t(noProject ? "scheduledTasks.row.noProjectHint" : task.enabled ? "scheduledTasks.row.disable" : "scheduledTasks.row.enable")}
      >
        <input type="checkbox" role="switch" checked={task.enabled} disabled={noProject && !task.enabled} onChange={props.onToggle} aria-label={task.name} />
      </label>
      <div className="session-main">
        <div className="session-title">{task.name}</div>
        <div className="session-meta">
          {noProject ? <span className="task-warning">{t("scheduledTasks.row.noProject")}</span> : <span>{props.projectNames}</span>}
          <span className="dot">·</span>
          <span>{frequencyText(task.frequency)}</span>
        </div>
      </div>
      <div className="task-facts">
        <span className="task-due">
          <CalendarClock size={13} /> {due === null ? t("scheduledTasks.row.inactive") : t("scheduledTasks.row.next", { date: dueText(due) })}
        </span>
        <span>
          {run && active
            ? one
              ? t("scheduledTasks.row.ofProject", { project: one, text: status })
              : status
            : run
            ? t("scheduledTasks.row.last", { status, date: relativeDate(run.endedAt ?? run.startedAt ?? run.createdAt, now) })
            : t("scheduledTasks.row.never")}
        </span>
        {failure && (
          <span className="task-failure" title={failure}>
            {failure}
          </span>
        )}
      </div>
      {active ? (
        <button className="icon-btn" title={t("scheduledTasks.row.stop")} onClick={() => props.onStop(activeCount)}>
          <Square size={14} />
        </button>
      ) : (
        <button className="icon-btn" title={t(canRun(task) ? "scheduledTasks.row.run" : "scheduledTasks.row.noProject")} disabled={!canRun(task)} onClick={props.onRun}>
          <Play size={14} />
        </button>
      )}
      <button className="icon-btn" title={t("scheduledTasks.row.edit")} onClick={props.onEdit}>
        <Pencil size={14} />
      </button>
      <button className="icon-btn danger" title={t(active ? "scheduledTasks.row.deleteActive" : "common.delete")} disabled={active} onClick={props.onDelete}>
        <Trash2 size={14} />
      </button>
    </div>
  );
}

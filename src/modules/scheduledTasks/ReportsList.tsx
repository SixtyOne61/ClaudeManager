// Partie « Comptes rendus » de la vue Tâches planifiées : une ligne par exécution, de la plus
// récente à la plus ancienne, filtrable par tâche et par projet. Un compte rendu se déplie sous
// sa ligne, ce qui le marque lu.

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, MessageCircle, Square, Trash2, TriangleAlert } from "lucide-react";
import { confirmWarning } from "../../confirm";
import { formatDuration, relativeDate } from "../../format";
import { useHighlighter } from "../../highlight";
import { t } from "../../i18n";
import { renderMarkdown } from "../../markdown";
import { onMarkdownClick } from "../../markdownLinks";
import { STATUS_LABEL, dueText, reasonText, warningText } from "./labels";
import { conversationOf, filterRuns, isTaskActive, isUnread, markRead, removeRun, type Run } from "./runs";
import { updateRuns } from "./store";

interface Props {
  runs: Run[];
  now: number;
  projectName: (key: string) => string;
  conversationExists: (sessionId: string) => boolean;
  onOpenConversation: (sessionId: string) => void;
  onStop: (run: Run) => void;
  onError: (e: unknown) => void;
}

export function ReportsList({ runs, now, projectName, conversationExists, onOpenConversation, onStop, onError }: Props) {
  const [taskId, setTaskId] = useState<string | null>(null);
  const [project, setProject] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  // Choix tirés des exécutions : une tâche supprimée garde ses comptes rendus. Nom le plus récent.
  const taskNames = new Map(runs.map((r) => [r.taskId, r.taskName]));
  const projectKeys = [...new Set(runs.flatMap((r) => r.projects))];
  // Un choix qui n'a plus aucune exécution (la dernière vient d'être supprimée) ne filtre plus.
  const filter = {
    taskId: taskId !== null && taskNames.has(taskId) ? taskId : null,
    project: project !== null && projectKeys.includes(project) ? project : null,
  };
  const shown = filterRuns(runs, filter);

  const toggle = (run: Run) => {
    setOpenId(openId === run.id ? null : run.id);
    if (isUnread(run)) updateRuns((all) => markRead(all, run.id)).catch(onError);
  };

  const remove = async (run: Run) => {
    // Sans compte rendu, il n'y a rien à perdre : pas de question.
    if (run.report && !(await confirmWarning(t("scheduledTasks.reports.deleteConfirm", { name: run.taskName }), t("scheduledTasks.reports.deleteTitle"), t("common.delete")))) return;
    await updateRuns((all) => removeRun(all, run.id));
  };

  if (runs.length === 0) return <div className="empty">{t("scheduledTasks.reports.empty")}</div>;
  return (
    <>
      <div className="report-filters">
        <select className="select" aria-label={t("scheduledTasks.reports.filterTask")} value={filter.taskId ?? ""} onChange={(e) => setTaskId(e.target.value || null)}>
          <option value="">{t("scheduledTasks.reports.allTasks")}</option>
          {[...taskNames].map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <select className="select" aria-label={t("scheduledTasks.reports.filterProject")} value={filter.project ?? ""} onChange={(e) => setProject(e.target.value || null)}>
          <option value="">{t("scheduledTasks.reports.allProjects")}</option>
          {projectKeys.map((key) => (
            <option key={key} value={key}>
              {projectName(key)}
            </option>
          ))}
        </select>
      </div>
      {shown.length === 0 && <div className="empty">{t("scheduledTasks.reports.noMatch")}</div>}
      {shown.map((run) => {
        const sessionId = conversationOf(run, conversationExists);
        return (
          <RunRow
            key={run.id}
            run={run}
            now={now}
            open={openId === run.id}
            projectName={projectName}
            onToggle={() => toggle(run)}
            onConversation={sessionId ? () => onOpenConversation(sessionId) : null}
            onStop={() => onStop(run)}
            onDelete={() => void remove(run).catch(onError)}
          />
        );
      })}
    </>
  );
}

function RunRow(props: {
  run: Run;
  now: number;
  open: boolean;
  projectName: (key: string) => string;
  onToggle: () => void;
  /** null : la conversation n'existe pas, ou plus. */
  onConversation: (() => void) | null;
  onStop: () => void;
  onDelete: () => void;
}) {
  const { run, now, projectName } = props;
  const open = props.open && !!run.report;
  const unread = isUnread(run);
  const reason = reasonText(run.status);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <>
      <div className={"task-row" + (unread ? " unread" : "")}>
        <button className="report-toggle" aria-expanded={run.report ? open : undefined} disabled={!run.report} onClick={props.onToggle}>
          <Chevron size={14} />
          <span className="session-main">
            <span className="session-title">{run.taskName}</span>
            <span className="session-meta">
              <span>{run.projects.map(projectName).join(", ")}</span>
              <span className="dot">·</span>
              <span>{relativeDate(run.endedAt ?? run.startedAt ?? run.createdAt, now)}</span>
            </span>
          </span>
          {unread && <span className="report-unread" role="img" aria-label={t("scheduledTasks.reports.unread")} title={t("scheduledTasks.reports.unread")} />}
        </button>
        <div className="task-facts">
          <span>{t(STATUS_LABEL[run.status.kind])}</span>
          {reason && (
            <span className="task-failure" title={reason}>
              {reason}
            </span>
          )}
        </div>
        {!run.report && props.onConversation && (
          <button className="icon-btn" title={t("scheduledTasks.reports.openConversation")} onClick={props.onConversation}>
            <MessageCircle size={14} />
          </button>
        )}
        {isTaskActive([run], run.taskId) ? (
          <button className="icon-btn" title={t("scheduledTasks.row.stop")} onClick={props.onStop}>
            <Square size={14} />
          </button>
        ) : (
          <button className="icon-btn danger" title={t("common.delete")} onClick={props.onDelete}>
            <Trash2 size={14} />
          </button>
        )}
      </div>
      {open && <ReportDetail run={run} report={run.report!} projectName={projectName} onDiscuss={props.onConversation} />}
    </>
  );
}

function ReportDetail({ run, report, projectName, onDiscuss }: { run: Run; report: NonNullable<Run["report"]>; projectName: (key: string) => string; onDiscuss: (() => void) | null }) {
  const hl = useHighlighter();
  const html = useMemo(() => renderMarkdown(report.text), [report.text, hl]);
  return (
    <div className="report">
      <dl className="report-facts">
        <dt>{t("scheduledTasks.reports.task")}</dt>
        <dd>{run.taskName}</dd>
        <dt>{t("scheduledTasks.reports.projects")}</dt>
        <dd>{run.projects.map(projectName).join(", ")}</dd>
        <dt>{t("scheduledTasks.reports.scheduledFor")}</dt>
        <dd>{run.scheduledFor === null ? t("scheduledTasks.reports.manual", { date: dueText(run.createdAt) }) : dueText(run.scheduledFor)}</dd>
        {run.startedAt !== undefined && run.endedAt !== undefined && (
          <>
            <dt>{t("scheduledTasks.reports.duration")}</dt>
            <dd>{formatDuration(run.endedAt - run.startedAt)}</dd>
          </>
        )}
      </dl>
      {report.warnings.map((w) => (
        <div key={w.code + w.project} className="report-warning task-warning">
          <TriangleAlert size={13} /> {warningText(w, projectName)}
          {w.code === "filesChanged" && (
            <ul>
              {w.files.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          )}
        </div>
      ))}
      <div className="report-text markdown" onClick={onMarkdownClick} dangerouslySetInnerHTML={{ __html: html }} />
      <div className="report-actions">
        <button className="btn small primary" disabled={!onDiscuss} title={t(onDiscuss ? "scheduledTasks.reports.discussHint" : "scheduledTasks.reports.discussGone")} onClick={() => onDiscuss?.()}>
          {t("scheduledTasks.reports.discuss")}
        </button>
      </div>
    </div>
  );
}

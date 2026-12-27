// Partie « Comptes rendus » de la vue Tâches planifiées : une ligne par exécution, de la plus
// récente à la plus ancienne, filtrable par tâche et par projet. Un compte rendu se déplie sous
// sa ligne, ce qui le marque lu. *Modifier le code* : la branche s'y traite ou s'y jette, aussi
// après un échec qui a laissé du travail.

import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight, MessageCircle, Square, Trash2, TriangleAlert } from "lucide-react";
import { confirmWarning } from "../../confirm";
import { formatDuration, relativeDate } from "../../format";
import { useHighlighter } from "../../highlight";
import { t } from "../../i18n";
import { renderMarkdown } from "../../markdown";
import { onMarkdownClick } from "../../markdownLinks";
import { dueText, reasonText, statusText, warningText } from "./labels";
import { checkWorktree, closeBranch, deleteRun, isHeld } from "./runner";
import { conversationOf, filterRuns, hasLiveWorktree, isBranchPending, isTaskActive, isUnread, markRead, type Run, type RunWorktree } from "./runs";
import { updateRuns } from "./store";

interface Props {
  runs: Run[];
  now: number;
  projectName: (key: string) => string;
  conversationExists: (sessionId: string) => boolean;
  onOpenConversation: (sessionId: string) => void;
  onOpenChanges: (sessionId: string, cwd: string, title: string) => void;
  onStop: (run: Run) => void;
  onError: (e: unknown) => void;
}

export function ReportsList({ runs, now, projectName, conversationExists, onOpenConversation, onOpenChanges, onStop, onError }: Props) {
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
    // L'utilisateur a pu y travailler depuis, par « Discuter ».
    void checkWorktree(run);
  };

  const remove = async (run: Run) => {
    // Sans compte rendu, il n'y a rien à perdre : pas de question.
    if (run.report && !(await confirmWarning(t("scheduledTasks.reports.deleteConfirm", { name: run.taskName }), t("scheduledTasks.reports.deleteTitle"), t("common.delete")))) return;
    await deleteRun(run);
  };

  const discard = async (run: Run, { branch }: RunWorktree) => {
    if (await confirmWarning(t("scheduledTasks.branch.discardConfirm", { branch }), t("scheduledTasks.branch.discardTitle"), t("scheduledTasks.branch.discard"))) await closeBranch(run, true);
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
            onChanges={(sessionId, w) => onOpenChanges(sessionId, w.cwd, run.taskName)}
            onTreated={() => closeBranch(run, false).catch(onError)}
            onDiscard={(w) => discard(run, w).catch(onError)}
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
  onChanges: (sessionId: string, w: RunWorktree) => void;
  onTreated: () => Promise<void>;
  onDiscard: (w: RunWorktree) => Promise<void>;
  onStop: () => void;
  onDelete: () => void;
}) {
  const { run, now, projectName } = props;
  const pending = isBranchPending(run);
  // Un échec se déplie aussi quand il a laissé une branche à traiter.
  const hasDetail = !!run.report || pending;
  const open = props.open && hasDetail;
  const unread = isUnread(run);
  const reason = reasonText(run.status);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <>
      <div className={"task-row" + (unread ? " unread" : "")}>
        <button className="report-toggle" aria-expanded={hasDetail ? open : undefined} disabled={!hasDetail} onClick={props.onToggle}>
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
          <span>{statusText(run.status, isHeld(run))}</span>
          {reason && (
            <span className="task-failure" title={reason}>
              {reason}
            </span>
          )}
          {pending && <span className="task-warning">{t("scheduledTasks.branch.pending")}</span>}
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
          <button className="icon-btn danger" title={t(pending ? "scheduledTasks.reports.deletePending" : "common.delete")} disabled={pending} onClick={props.onDelete}>
            <Trash2 size={14} />
          </button>
        )}
      </div>
      {open && (
        <ReportDetail run={run} reason={reason} projectName={projectName} onDiscuss={props.onConversation} onChanges={props.onChanges} onTreated={props.onTreated} onDiscard={props.onDiscard} />
      )}
    </>
  );
}

function ReportDetail(props: {
  run: Run;
  /** Raison de l'échec, en entier. */
  reason: string | null;
  projectName: (key: string) => string;
  onDiscuss: (() => void) | null;
  onChanges: (sessionId: string, w: RunWorktree) => void;
  onTreated: () => Promise<void>;
  onDiscard: (w: RunWorktree) => Promise<void>;
}) {
  const { run, reason, projectName, onDiscuss } = props;
  const { report, worktree, sessionId } = run;
  const hl = useHighlighter();
  const html = useMemo(() => (report ? renderMarkdown(report.text) : null), [report, hl]);
  /** Worktree en cours de suppression. */
  const [busy, setBusy] = useState(false);
  const act = (action: () => Promise<void>) => {
    setBusy(true);
    void action().finally(() => setBusy(false));
  };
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
        {worktree && (
          <>
            <dt>{t("scheduledTasks.branch.label")}</dt>
            <dd>
              {hasLiveWorktree(run) ? worktree.branch : t(worktree.state === "treated" ? "scheduledTasks.branch.treated" : "scheduledTasks.branch.discarded", { branch: worktree.branch })}
            </dd>
            <dt>{t("scheduledTasks.branch.base")}</dt>
            <dd>{worktree.baseBranch ? `${worktree.baseBranch} (${worktree.base.slice(0, 7)})` : worktree.base.slice(0, 7)}</dd>
            {report && (
              <>
                <dt>{t("scheduledTasks.branch.commit")}</dt>
                <dd>{report.commit ?? t("scheduledTasks.branch.nothing")}</dd>
              </>
            )}
          </>
        )}
      </dl>
      {reason && <pre className="report-failure">{reason}</pre>}
      {report?.warnings.map((w) => (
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
      {html !== null && <div className="report-text markdown" onClick={onMarkdownClick} dangerouslySetInnerHTML={{ __html: html }} />}
      <div className="report-actions">
        <button className="btn small primary" disabled={!onDiscuss} title={t(onDiscuss ? "scheduledTasks.reports.discussHint" : worktree && !hasLiveWorktree(run) ? "scheduledTasks.reports.discussNoWorktree" : "scheduledTasks.reports.discussGone")} onClick={() => onDiscuss?.()}>
          {t("scheduledTasks.reports.discuss")}
        </button>
        {worktree && isBranchPending(run) && (
          <>
            <button className="btn small" disabled={!sessionId || busy} onClick={() => sessionId && props.onChanges(sessionId, worktree)}>
              {t("scheduledTasks.branch.changes")}
            </button>
            <button className="btn small" disabled={busy} title={t("scheduledTasks.branch.treatHint")} onClick={() => act(props.onTreated)}>
              {t("scheduledTasks.branch.treat")}
            </button>
            <button className="btn small danger" disabled={busy} title={t("scheduledTasks.branch.discardHint")} onClick={() => act(() => props.onDiscard(worktree))}>
              {t("scheduledTasks.branch.discard")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

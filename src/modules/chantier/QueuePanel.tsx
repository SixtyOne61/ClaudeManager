// Bloc « File » en haut de la vue Chantier (voir .scratch/file-chantier/spec.md) : état de la
// file, ses tickets (état, commit, avertissement de blocage, conversation), monter / descendre /
// retirer, options (dont la review avant le commit, proposée avec le module Review), et les boutons Démarrer / Reprendre, Pause, Arrêter, Vider, et Annuler
// (une Pause ou un Arrêter demandés pendant un ticket). Les décisions
// sont dans queue.ts, l'exécution dans queueRunner.ts.

import { useEffect, useState } from "react";
import { message } from "@tauri-apps/plugin-dialog";
import { ArrowDown, ArrowUp, Ban, CircleCheck, CircleDot, Circle, CircleX, GitCommitHorizontal, Hourglass, ListOrdered, Pause, Play, Square, Trash2, Undo2, X } from "lucide-react";
import { errorMessage, reviewerAgentUsable, type Lot, type QueueOptions, type QueueReview, type ReviewerAgent, type VcsKind } from "../../api";
import { detectVcsKind, useVcsKind } from "../../changes";
import { t } from "../../i18n";
import { confirmWarning } from "../../confirm";
import { ActivityDot } from "../../components/Activity";
import type { Activity } from "../../activity";
import { cachedReviewerAgents, loadReviewerAgents } from "../review/command";
import { activeReview, blockWarning, missingReviewer, reviewOffered, waitsForUser, canClear, clearQueue, isQueueActive, moveItem, removeItem, runningItem, setQueueOptions, type QueueItem, type TicketQueue } from "./queue";
import { keepQueueGoing, pauseQueue, reasonText, startQueue, stopQueue } from "./queueRunner";
import { updateQueue } from "./queueStore";
import { ticketNumber } from "./board";

interface Props {
  projectKey: string;
  path: string | null;
  queue: TicketQueue;
  /** Chantier lu (null : lecture en cours), pour les avertissements de blocage. */
  lots: Lot[] | null;
  activities: ReadonlyMap<string, Activity>;
  /** Module Review activé : propose la review avant le commit. */
  reviewEnabled: boolean;
  /** Conversations du projet qui tournent dans son dossier (hors worktree), hors file : prévenir avant de démarrer. */
  otherLiveConversations: () => number;
  onOpenFile: (rel: string) => void;
  onOpenConversation: (sessionId: string) => void;
}

const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function QueuePanel({ projectKey, path, queue, lots, activities, reviewEnabled, otherLiveConversations, onOpenFile, onOpenConversation }: Props) {
  // null : pas encore connu.
  const vcs = useVcsKind(path) ?? null;
  const [starting, setStarting] = useState(false);
  const git = vcs === "git";
  const reviewCtx = { reviewEnabled, vcs };

  const edit = (f: (q: TicketQueue) => TicketQueue) => updateQueue(projectKey, (q) => (q ? f(q) : q));
  const setOption = (patch: Partial<QueueOptions>) => edit((q) => setQueueOptions(q, patch));
  const status = queue.status;
  const active = isQueueActive(queue);
  const current = runningItem(queue);
  const pending = queue.items.some((it) => it.state === "waiting" || it.state === "failed");
  const userTurn = waitsForUser(status);
  // Fin de tour sans `done` (ou statut illisible) : « Reprendre » relit le ticket (fini ou corrigé à la main entre-temps).
  const recheck = status.kind === "paused" && (status.reason.code === "notDone" || status.reason.code === "unreadableStatus");
  const canStart = !active && (!userTurn || recheck) && (pending || !!current);

  const start = async () => {
    // Détecté à nouveau : les contrôles qui suivent en dépendent, et la file fera sa propre détection.
    let kind: VcsKind | null = null;
    if (path && (queue.options.commit || queue.options.review)) {
      setStarting(true);
      try {
        kind = await detectVcsKind(path);
      } catch (e) {
        await message(errorMessage(e), { title: t("chantier.queue.title"), kind: "warning" });
        return;
      } finally {
        setStarting(false);
      }
    }
    // Reviewer spécialisé supprimé : la file ne démarre pas (jamais de repli sur le reviewer de base).
    const review = activeReview(queue.options, { reviewEnabled, vcs: kind });
    if (review?.agent) {
      const agents = await loadReviewerAgents(path).catch(() => null);
      const missing = agents ? missingReviewer(review, agents) : null;
      if (missing) {
        await message(t("chantier.queue.reviewerMissingStart", { agent: missing }), { title: t("chantier.queue.title"), kind: "warning" });
        return;
      }
    }
    const others = otherLiveConversations();
    if (others > 0 && queue.options.commit && kind === "git") {
      const ok = await confirmWarning(t("chantier.queue.othersConfirm", { count: others }), t("chantier.queue.title"), t("chantier.queue.startAnyway"));
      if (!ok) return;
    }
    startQueue(projectKey);
  };

  const statusLine = (() => {
    switch (status.kind) {
      case "ready":
        return t("chantier.queue.status.ready");
      case "running":
        return current ? t("chantier.queue.status.runningTicket", { ticket: ticketNumber(current.number) }) : t("chantier.queue.status.running");
      case "waitingLimit":
        return status.known ? t("chantier.queue.status.waitingLimit", { time: time(status.until) }) : t("chantier.queue.status.retryLimit", { time: time(status.until) });
      case "paused":
        return t("chantier.queue.status.paused", { reason: reasonText(status.reason) });
      case "stopped":
        return t("chantier.queue.status.stopped", { reason: reasonText(status.reason) });
      case "finished":
        return t("chantier.queue.status.finished");
    }
  })();

  return (
    <section className={"chantier-queue " + status.kind}>
      <div className="chantier-queue-head">
        <ListOrdered size={15} />
        <span className="chantier-queue-title">{t("chantier.queue.title")}</span>
        <span className="count">{queue.items.length}</span>
        <span className="chantier-queue-status" title={statusLine}>
          {status.kind === "waitingLimit" && <Hourglass size={12} />} {statusLine}
          {queue.then && current && (
            <span>· {t(queue.then === "stop" ? "chantier.queue.status.stopAfter" : "chantier.queue.status.pauseAfter", { ticket: ticketNumber(current.number) })}</span>
          )}
        </span>
        <span className="chantier-queue-actions">
          {queue.then && current && (
            <button className="btn small ghost" onClick={() => keepQueueGoing(projectKey)} title={t("chantier.queue.keepGoingHint")}>
              <Undo2 size={12} /> {t("chantier.queue.keepGoing")}
            </button>
          )}
          {canStart && (
            <button className="btn small primary" onClick={() => void start()} disabled={!path || starting}>
              <Play size={12} /> {status.kind === "ready" ? t("chantier.queue.start") : t("chantier.queue.resume")}
            </button>
          )}
          {(active || userTurn) && !queue.then && (
            <button className="btn small" onClick={() => pauseQueue(projectKey)} title={current ? t("chantier.queue.pauseHint") : undefined}>
              <Pause size={12} /> {t("chantier.queue.pause")}
            </button>
          )}
          {(active || status.kind === "paused") && queue.then !== "stop" && (
            <button className="btn small" onClick={() => stopQueue(projectKey)} title={current ? t("chantier.queue.stopHint") : undefined}>
              <Square size={12} /> {t("chantier.queue.stop")}
            </button>
          )}
          {canClear(queue) && (
            <button className="btn small ghost" onClick={() => edit(clearQueue)}>
              <Trash2 size={12} /> {t("chantier.queue.clear")}
            </button>
          )}
        </span>
      </div>
      <div className="chantier-queue-options">
        {git && (
          <label title={t("chantier.queue.option.commitHint")}>
            <input type="checkbox" checked={queue.options.commit} onChange={(e) => setOption({ commit: e.target.checked })} /> {t("chantier.queue.option.commit")}
          </label>
        )}
        <label title={t("chantier.queue.option.skipHumanHint")}>
          <input type="checkbox" checked={queue.options.skipHuman} onChange={(e) => setOption({ skipHuman: e.target.checked })} /> {t("chantier.queue.option.skipHuman")}
        </label>
        <label title={t("chantier.queue.option.resumeAfterLimitHint")}>
          <input type="checkbox" checked={queue.options.resumeAfterLimit} onChange={(e) => setOption({ resumeAfterLimit: e.target.checked })} />{" "}
          {t("chantier.queue.option.resumeAfterLimit")}
        </label>
        <label title={t("chantier.queue.option.stepByStepHint")}>
          <input type="checkbox" checked={!!queue.options.stepByStep} onChange={(e) => setOption({ stepByStep: e.target.checked })} /> {t("chantier.queue.option.stepByStep")}
        </label>
        {reviewOffered(reviewCtx) && (
          <ReviewOption cwd={path} value={queue.options.review ?? null} needsCommit={git && !queue.options.commit} onChange={(review) => setOption({ review })} />
        )}
      </div>
      <div className="chantier-queue-items">
        {queue.items.map((it, i) => (
          <QueueRow
            key={it.ticket}
            item={it}
            first={i === 0}
            last={i === queue.items.length - 1}
            blockedBy={lots ? blockWarning(queue, i, lots) : []}
            activity={it.sessionId ? activities.get(it.sessionId) : undefined}
            onMove={(delta) => edit((q) => moveItem(q, it.ticket, delta))}
            onRemove={() => edit((q) => removeItem(q, it.ticket))}
            onOpenFile={onOpenFile}
            onOpenConversation={onOpenConversation}
          />
        ))}
      </div>
    </section>
  );
}

/** Valeur du menu : aucune, reviewer de base, ou `a:<nom>`. */
const reviewValue = (r: QueueReview | null) => (!r ? "none" : r.agent === null ? "base" : `a:${r.agent}`);
const reviewOf = (v: string): QueueReview | null => (v === "none" ? null : v === "base" ? { agent: null } : { agent: v.slice(2) });

/**
 * Menu « Review avant le commit » : Aucune, Reviewer de base, puis les reviewers spécialisés
 * utilisables (même liste que le menu de `/pair-review`). Un reviewer choisi puis supprimé reste
 * affiché, marqué introuvable. Grisé en git sans « Un commit par ticket ».
 */
export function ReviewOption({
  cwd,
  value,
  needsCommit = false,
  onChange,
}: {
  cwd: string | null;
  value: QueueReview | null;
  needsCommit?: boolean;
  onChange: (review: QueueReview | null) => void;
}) {
  const [agents, setAgents] = useState<ReviewerAgent[]>(() => cachedReviewerAgents(cwd) ?? []);
  const reload = () => {
    loadReviewerAgents(cwd).then(setAgents, () => {
      /* backend indisponible : on garde la liste connue */
    });
  };
  useEffect(reload, [cwd]);
  const usable = agents.filter(reviewerAgentUsable);
  const missing = value?.agent && !usable.some((a) => a.name === value.agent) ? value.agent : null;
  return (
    <label className="chantier-queue-review" title={needsCommit ? t("chantier.queue.option.reviewNeedsCommit") : t("chantier.queue.option.reviewHint")}>
      {t("chantier.queue.option.review")}{" "}
      <select value={reviewValue(value)} disabled={needsCommit} onFocus={reload} onChange={(e) => onChange(reviewOf(e.target.value))}>
        <option value="none">{t("chantier.queue.option.reviewNone")}</option>
        <option value="base">{t("chantier.queue.option.reviewBase")}</option>
        {usable.map((a) => (
          <option key={a.name} value={`a:${a.name}`}>
            {a.name}
          </option>
        ))}
        {missing && <option value={`a:${missing}`}>{t("chantier.queue.option.reviewMissing", { agent: missing })}</option>}
      </select>
      {needsCommit && <span> ({t("chantier.queue.option.reviewNeedsCommit")})</span>}
    </label>
  );
}

/** État d'un ticket de la file (clés écrites en entier, pour la vérification du catalogue). */
function itemStateText(it: QueueItem): string {
  switch (it.state) {
    case "waiting":
      return t("chantier.queue.item.waiting");
    case "running":
      return t("chantier.queue.item.running");
    case "reviewing":
      return it.review?.outcome === "notApproved"
        ? t("chantier.queue.item.reviewNotApproved")
        : t("chantier.queue.item.reviewing", { iteration: it.review?.iteration ?? 1, max: it.review?.max ?? 1 });
    case "done":
      return t("chantier.queue.item.done");
    case "alreadyDone":
      return t("chantier.queue.item.alreadyDone");
    case "skipped":
      return t("chantier.queue.item.skipped");
    case "failed":
      return t("chantier.queue.item.failed");
  }
}

function ItemIcon({ item }: { item: QueueItem }) {
  switch (item.state) {
    case "running":
    case "reviewing":
      return <CircleDot size={14} className="chantier-ticket-icon inProgress" />;
    case "done":
    case "alreadyDone":
      return <CircleCheck size={14} className="chantier-ticket-icon done" />;
    case "skipped":
      return <Ban size={14} className="chantier-ticket-icon wontfix" />;
    case "failed":
      return <CircleX size={14} className="chantier-ticket-icon failed" />;
    default:
      return <Circle size={14} className="chantier-ticket-icon todo" />;
  }
}

function QueueRow({
  item: it,
  first,
  last,
  blockedBy,
  activity,
  onMove,
  onRemove,
  onOpenFile,
  onOpenConversation,
}: {
  item: QueueItem;
  first: boolean;
  last: boolean;
  blockedBy: number[];
  activity: Activity | undefined;
  onMove: (delta: number) => void;
  onRemove: () => void;
  onOpenFile: (rel: string) => void;
  onOpenConversation: (sessionId: string) => void;
}) {
  const state =
    it.state === "failed" && it.reason ? reasonText(it.reason) : it.state === "done" && it.commit ? t("chantier.queue.item.committed") : itemStateText(it);
  return (
    <div className={"chantier-ticket chantier-queue-item " + it.state}>
      <ItemIcon item={it} />
      <span className="chantier-ticket-number">{ticketNumber(it.number)}</span>
      <button className="link-btn chantier-ticket-title" title={it.ticket} onClick={() => onOpenFile(it.ticket)}>
        {it.title}
      </button>
      <span className="chantier-status chantier-queue-lot">{it.lotTitle}</span>
      <span className={"chantier-status chantier-queue-state " + it.state} title={state}>
        {state}
      </span>
      {it.commit && (
        <span className="chantier-status chantier-queue-commit" title={t("chantier.queue.item.commitHint")}>
          <GitCommitHorizontal size={11} /> {it.commit}
        </span>
      )}
      {blockedBy.length > 0 && <span className="chantier-blocked">{t("chantier.queue.item.blockedOutside", { numbers: blockedBy.map(ticketNumber).join(", ") })}</span>}
      {it.sessionId && (
        <span className="chantier-conv">
          <button className="btn small chantier-conv-main" title={t("chantier.queue.item.openConversation")} onClick={() => onOpenConversation(it.sessionId!)}>
            <ActivityDot activity={activity} compact />
          </button>
        </span>
      )}
      <span className="chantier-queue-row-actions">
        <button className="icon-btn bare" disabled={first || it.state !== "waiting"} onClick={() => onMove(-1)} title={t("chantier.queue.item.up")} aria-label={t("chantier.queue.item.up")}>
          <ArrowUp size={13} />
        </button>
        <button className="icon-btn bare" disabled={last || it.state !== "waiting"} onClick={() => onMove(1)} title={t("chantier.queue.item.down")} aria-label={t("chantier.queue.item.down")}>
          <ArrowDown size={13} />
        </button>
        <button className="icon-btn bare" disabled={it.state === "running" || it.state === "reviewing"} onClick={onRemove} title={t("chantier.queue.item.remove")} aria-label={t("chantier.queue.item.remove")}>
          <X size={13} />
        </button>
      </span>
    </div>
  );
}

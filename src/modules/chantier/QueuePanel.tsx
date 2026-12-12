// Bloc « File » en haut de la vue Chantier (voir .scratch/file-chantier/spec.md) : état de la
// file, ses tickets (état, commit, avertissement de blocage, conversation), monter / descendre /
// retirer, options, et les boutons Démarrer / Reprendre, Pause, Arrêter, Vider, et Annuler
// (une Pause ou un Arrêter demandés pendant un ticket). Les décisions
// sont dans queue.ts, l'exécution dans queueRunner.ts.

import { useEffect, useState } from "react";
import { ask } from "@tauri-apps/plugin-dialog";
import { ArrowDown, ArrowUp, Ban, CircleCheck, CircleDot, Circle, CircleX, GitCommitHorizontal, Hourglass, ListOrdered, Pause, Play, Square, Trash2, Undo2, X } from "lucide-react";
import { api, type Lot, type QueueOptions } from "../../api";
import { t } from "../../i18n";
import { ActivityDot } from "../../components/Activity";
import type { Activity } from "../../activity";
import { blockWarning, waitsForUser, canClear, clearQueue, isQueueActive, moveItem, removeItem, runningItem, setQueueOptions, type QueueItem, type TicketQueue } from "./queue";
import { editQueue, keepQueueGoing, pauseQueue, reasonText, startQueue, stopQueue } from "./queueRunner";

interface Props {
  projectKey: string;
  path: string | null;
  queue: TicketQueue;
  /** Chantier lu (null : lecture en cours), pour les avertissements de blocage. */
  lots: Lot[] | null;
  activities: ReadonlyMap<string, Activity>;
  /** Conversations du projet qui tournent dans son dossier (hors worktree), hors file : prévenir avant de démarrer. */
  otherLiveConversations: () => number;
  onOpenFile: (rel: string) => void;
  onOpenConversation: (sessionId: string) => void;
}

const num = (n: number) => String(n).padStart(2, "0");
const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function QueuePanel({ projectKey, path, queue, lots, activities, otherLiveConversations, onOpenFile, onOpenConversation }: Props) {
  const [git, setGit] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    if (path) api.vcsDetect(path).then((r) => alive && setGit(r.kind === "git"), () => alive && setGit(false));
    return () => {
      alive = false;
    };
  }, [path]);

  const edit = (f: (q: TicketQueue) => TicketQueue) => editQueue(projectKey, (q) => (q ? f(q) : q));
  const setOption = (patch: Partial<QueueOptions>) => edit((q) => setQueueOptions(q, patch));
  const status = queue.status;
  const active = isQueueActive(queue);
  const current = runningItem(queue);
  const pending = queue.items.some((it) => it.state === "waiting" || it.state === "failed");
  const userTurn = waitsForUser(status);
  // Fin de tour sans `done` : « Reprendre » relit le ticket (fini à la main entre-temps).
  const recheck = status.kind === "paused" && status.reason.code === "notDone";
  const canStart = !active && (!userTurn || recheck) && (pending || !!current);

  const start = async () => {
    const others = otherLiveConversations();
    if (others > 0 && queue.options.commit && git) {
      const ok = await ask(t("chantier.queue.othersConfirm", { count: others }), {
        title: t("chantier.queue.title"),
        kind: "warning",
        okLabel: t("chantier.queue.startAnyway"),
        cancelLabel: t("common.cancel"),
      });
      if (!ok) return;
    }
    startQueue(projectKey);
  };

  const statusLine = (() => {
    switch (status.kind) {
      case "ready":
        return t("chantier.queue.status.ready");
      case "running":
        return current ? t("chantier.queue.status.runningTicket", { ticket: num(current.number) }) : t("chantier.queue.status.running");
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
            <span className="muted"> · {t(queue.then === "stop" ? "chantier.queue.status.stopAfter" : "chantier.queue.status.pauseAfter", { ticket: num(current.number) })}</span>
          )}
        </span>
        <span className="chantier-queue-actions">
          {queue.then && current && (
            <button className="btn small ghost" onClick={() => keepQueueGoing(projectKey)} title={t("chantier.queue.keepGoingHint")}>
              <Undo2 size={12} /> {t("chantier.queue.keepGoing")}
            </button>
          )}
          {canStart && (
            <button className="btn small primary" onClick={() => void start()} disabled={!path}>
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

/** État d'un ticket de la file (clés écrites en entier, pour la vérification du catalogue). */
function itemStateText(it: QueueItem): string {
  switch (it.state) {
    case "waiting":
      return t("chantier.queue.item.waiting");
    case "running":
      return t("chantier.queue.item.running");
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
      <span className="chantier-ticket-number">{num(it.number)}</span>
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
      {blockedBy.length > 0 && <span className="chantier-blocked">{t("chantier.queue.item.blockedOutside", { numbers: blockedBy.map(num).join(", ") })}</span>}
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
        <button className="icon-btn bare" disabled={it.state === "running"} onClick={onRemove} title={t("chantier.queue.item.remove")} aria-label={t("chantier.queue.item.remove")}>
          <X size={13} />
        </button>
      </span>
    </div>
  );
}

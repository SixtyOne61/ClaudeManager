// « Vue Chantier » : avancement des tickets du `.scratch/` d'un projet, affichée dans la zone
// principale comme la vue Hub (voir .scratch/chantier/spec.md, « Vue Chantier »). Lots avec
// leur barre de progression (en cours, puis non terminés, puis terminés repliés en bas) ;
// un lot déplié montre le lien vers sa spec et ses tickets en trois groupes. Cliquer le titre
// d'un ticket ouvre son fichier ; « Lancer ▾ » démarre une conversation pour le ticket (voir
// launch.ts). L'app lit les fichiers sans jamais les modifier.
//
// Tant que la vue est ouverte, le backend surveille `.scratch/` (voir chantier_watch.rs) et
// l'évènement `chantier-changed` fait relire le chantier, sans replier ni déplier les lots.

import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { ask } from "@tauri-apps/plugin-dialog";
import { ChevronDown, ChevronRight, ClipboardList, FileText, GitBranchPlus, ListPlus, Play } from "lucide-react";
import { api, type Config, type Lot, type PendingPrompt, type ProjectInfo, type Ticket } from "../../api";
import { colorStyle } from "../../util";
import { t } from "../../i18n";
import { worktreeNameError } from "../../pty";
import type { PromptRun } from "../../pendingPrompts";
import { ContextMenu, type MenuPosition } from "../../components/ContextMenu";
import { WorktreePrompt } from "../../components/Dialogs";
import { lotProgress, lotState, sortLots, ticketGroups, ticketNumber } from "./board";
import { ticketLaunchId, ticketPrompt } from "./launch";
import { chantierTemplate } from "./settings";

/** Évènement du backend : le `.scratch/` d'un projet surveillé a changé (dossier du projet). */
const EVT_CHANGED = "chantier-changed";

interface Props {
  project: ProjectInfo;
  name: string;
  color: string | null | undefined;
  config: Config;
  /** Lancements en cours ou échoués, par identifiant de prompt (voir `ticketLaunchId`). */
  promptRuns: Record<string, PromptRun>;
  /** Lance la conversation d'un ticket ; `worktree` : dans un nouveau worktree (vide = nom choisi par Claude Code). */
  onLaunch: (prompt: PendingPrompt, worktree?: string) => void;
  /** « Mettre en futur prompt » : ajoute le prompt du ticket à la liste du projet. */
  onQueue: (prompt: PendingPrompt) => void;
  onError: (e: unknown) => void;
}

/** Action demandée sur un ticket. */
type LaunchMode = "now" | "worktree" | "queue";

export function ChantierView({ project, name, color, config, promptRuns, onLaunch, onQueue, onError }: Props) {
  // null : lecture en cours.
  const [lots, setLots] = useState<Lot[] | null>(null);
  // Lots dépliés ou repliés à la main (par dossier) ; sinon, seuls les lots terminés sont repliés.
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map());
  // Ticket dont on demande le nom du worktree.
  const [worktreeFor, setWorktreeFor] = useState<{ lot: Lot; ticket: Ticket } | null>(null);

  const path = project.path;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // Lecture initiale (avec « Lecture… ») ou relecture après un changement (sans).
  const read = useCallback(
    (alive: () => boolean) =>
      path
        ? api
            .chantierRead(path)
            .then((l) => alive() && setLots(sortLots(l)))
            .catch((e) => {
              if (!alive()) return;
              setLots((prev) => prev ?? []);
              onErrorRef.current(e);
            })
        : setLots([]),
    [path],
  );

  useEffect(() => {
    setLots(null);
    setToggled(new Map());
    let alive = true;
    const isAlive = () => alive;
    read(isAlive);
    if (!path) return;
    api.chantierWatch(path).catch(() => {});
    const off = listen<string>(EVT_CHANGED, (e) => {
      if (e.payload === path) read(isAlive);
    });
    return () => {
      alive = false;
      off.then((f) => f());
      api.chantierUnwatch(path).catch(() => {});
    };
  }, [path, read]);

  const openFile = (rel: string) => path && api.chantierOpen(path, rel).catch(onError);
  const isOpen = (lot: Lot) => toggled.get(lot.dir) ?? lotState(lot) !== "finished";
  const toggle = (lot: Lot) => setToggled((m) => new Map(m).set(lot.dir, !isOpen(lot)));

  const runOf = (ticket: Ticket): PromptRun | undefined => promptRuns[ticketLaunchId(project.key, ticket)];
  const launch = async (lot: Lot, ticket: Ticket, mode: LaunchMode) => {
    if (mode === "queue") {
      onQueue(ticketPrompt(chantierTemplate(config), lot, ticket));
      return;
    }
    if (isBlocked(ticket)) {
      const ok = await ask(t("chantier.launch.blockedConfirm", { numbers: ticket.blockedBy.map(ticketNumber).join(", ") }), {
        title: t("chantier.launch.blockedTitle"),
        kind: "warning",
        okLabel: t("chantier.launch.launchAnyway"),
        cancelLabel: t("common.cancel"),
      });
      if (!ok) return;
    }
    if (mode === "worktree") setWorktreeFor({ lot, ticket });
    else onLaunch(ticketPrompt(chantierTemplate(config), lot, ticket, ticketLaunchId(project.key, ticket)));
  };

  return (
    <main className="main chantier-view">
      <header className="project-header" style={colorStyle(color)}>
        <div className="project-title">
          <h2>
            <ClipboardList size={18} className="chantier-view-icon" aria-hidden /> {t("chantier.view.title", { project: name })}
          </h2>
        </div>
        <p className="muted">{t("chantier.view.intro")}</p>
      </header>
      <div className="session-list chantier-body">
        {lots === null ? (
          <p className="muted">{t("chantier.view.loading")}</p>
        ) : lots.length === 0 ? (
          <p className="muted">{t("chantier.view.empty")}</p>
        ) : (
          lots.map((lot) => (
            <LotBlock
              key={lot.dir}
              lot={lot}
              open={isOpen(lot)}
              onToggle={() => toggle(lot)}
              onOpenFile={openFile}
              canLaunch={!!path}
              runOf={runOf}
              onLaunch={(ticket, mode) => void launch(lot, ticket, mode)}
            />
          ))
        )}
      </div>
      {worktreeFor && (
        <WorktreePrompt
          validate={worktreeNameError}
          onClose={() => setWorktreeFor(null)}
          onSubmit={(wt) => {
            const { lot, ticket } = worktreeFor;
            setWorktreeFor(null);
            onLaunch(ticketPrompt(chantierTemplate(config), lot, ticket, ticketLaunchId(project.key, ticket)), wt);
          }}
        />
      )}
    </main>
  );
}

/** Bloqué au sens de l'affichage : un ticket fait ou `wontfix` ne l'est plus. */
const isBlocked = (tk: Ticket) => tk.blocked && tk.group !== "done" && tk.group !== "wontfix";

interface TicketActions {
  onOpenFile: (rel: string) => void;
  canLaunch: boolean;
  runOf: (ticket: Ticket) => PromptRun | undefined;
  onLaunch: (ticket: Ticket, mode: LaunchMode) => void;
}

function LotBlock({ lot, open, onToggle, ...actions }: { lot: Lot; open: boolean; onToggle: () => void } & TicketActions) {
  const progress = lotProgress(lot);
  const state = lotState(lot);
  const percent = progress.total > 0 ? (progress.done / progress.total) * 100 : 0;
  const groups = ticketGroups(lot);
  return (
    <section className={"chantier-lot" + (state === "finished" ? " finished" : "")}>
      <div className="chantier-lot-head" onClick={onToggle} title={open ? t("common.collapse") : t("common.expand")}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span className="chantier-lot-title">{lot.title}</span>
        {lot.kind === "phase" && <span className="chantier-kind">{t("chantier.lot.phase")}</span>}
        <span className="chantier-progress" title={lot.dir}>
          <span className="chantier-bar">
            <span className="chantier-bar-fill" style={{ width: `${percent}%` }} />
          </span>
          <span className="chantier-progress-text">{t("chantier.lot.progress", { done: progress.done, total: progress.total })}</span>
        </span>
      </div>
      {open && (
        <div className="chantier-lot-body">
          {lot.spec && (
            <button className="link-btn chantier-spec" onClick={() => actions.onOpenFile(lot.spec!)}>
              <FileText size={13} /> {t("chantier.lot.openSpec")}
            </button>
          )}
          {lot.tickets.length === 0 && <p className="muted">{t("chantier.lot.noTickets")}</p>}
          <TicketGroup label={t("chantier.group.todo")} tickets={groups.todo} {...actions} />
          <TicketGroup label={t("chantier.group.inProgress")} tickets={groups.inProgress} {...actions} />
          <TicketGroup label={t("chantier.group.done")} tickets={groups.done} {...actions} />
        </div>
      )}
    </section>
  );
}

function TicketGroup({ label, tickets, ...actions }: { label: string; tickets: Ticket[] } & TicketActions) {
  if (tickets.length === 0) return null;
  return (
    <div className="chantier-group">
      <h4 className="chantier-group-title">
        {label} <span className="count">{tickets.length}</span>
      </h4>
      {tickets.map((tk) => (
        <TicketRow key={tk.path} ticket={tk} {...actions} />
      ))}
    </div>
  );
}

function TicketRow({ ticket: tk, onOpenFile, canLaunch, runOf, onLaunch }: { ticket: Ticket } & TicketActions) {
  const [menuAt, setMenuAt] = useState<MenuPosition | null>(null);
  const run = runOf(tk);
  const launching = run?.status === "launching";
  const pick = (mode: LaunchMode) => {
    setMenuAt(null);
    onLaunch(tk, mode);
  };
  return (
    <div className={"chantier-ticket" + (tk.group === "wontfix" ? " wontfix" : "")}>
      <span className="chantier-ticket-number">{ticketNumber(tk.number)}</span>
      <button className="link-btn chantier-ticket-title" title={tk.path} onClick={() => onOpenFile(tk.path)}>
        {tk.title}
      </button>
      {tk.unknownStatus && tk.status && <span className="chantier-status">{tk.status}</span>}
      {tk.group === "wontfix" && <span className="chantier-status">wontfix</span>}
      {isBlocked(tk) && <span className="chantier-blocked">{t("chantier.ticket.blockedBy", { numbers: tk.blockedBy.map(ticketNumber).join(", ") })}</span>}
      {run?.status === "error" && (
        <span className="chantier-launch-error" title={run.error}>
          {run.error}
        </span>
      )}
      <span className="chantier-launch">
        <button
          className="btn small chantier-launch-main"
          disabled={!canLaunch || launching}
          title={canLaunch ? t("chantier.launch.hint") : t("pendingPrompts.launchDisabled")}
          onClick={() => onLaunch(tk, "now")}
        >
          <Play size={12} /> {launching ? t("pendingPrompts.launching") : t("chantier.launch.launch")}
        </button>
        <button
          className="btn small chantier-launch-more"
          disabled={!canLaunch || launching}
          title={t("chantier.launch.more")}
          aria-label={t("chantier.launch.more")}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenuAt({ x: r.right - 200, y: r.bottom + 2 });
          }}
        >
          <ChevronDown size={12} />
        </button>
      </span>
      {menuAt && (
        <ContextMenu at={menuAt} onClose={() => setMenuAt(null)}>
          <button className="menu-item" onClick={() => pick("worktree")}>
            <GitBranchPlus size={13} /> {t("chantier.launch.inWorktree")}
          </button>
          <button className="menu-item" onClick={() => pick("queue")}>
            <ListPlus size={13} /> {t("chantier.launch.queue")}
          </button>
        </ContextMenu>
      )}
    </div>
  );
}

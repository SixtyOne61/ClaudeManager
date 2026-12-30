// « Vue Chantier » : avancement des tickets du `.scratch/` d'un projet, affichée dans la zone
// principale comme la vue Hub (voir .scratch/chantier/spec.md, « Vue Chantier »). Lots avec
// leur barre de progression (en cours, puis non terminés, puis terminés repliés en bas) ;
// un lot déplié montre le lien vers sa spec et ses tickets en trois groupes. Cliquer le titre
// d'un ticket ouvre son fichier. Un lot sans ticket n'est qu'une spec : une ligne simple, en bas,
// qui ouvre la spec ; « Lancer ▾ » démarre une conversation pour le ticket (voir
// launch.ts). L'app lit les fichiers sans jamais les modifier.
//
// Les dossiers de `.scratch/` sans spec ni ticket (notes, audit…) ne sont pas des lots : ils sont
// listés en bas, « À nettoyer », et peuvent être mis à la Corbeille (seule écriture de la vue).
//
// Lien ticket ↔ conversation (voir links.ts) : un ticket lancé montre la pastille d'état de sa
// dernière conversation (clic : l'ouvrir) et un menu des précédentes ; tant que cette
// conversation est *en cours* ou *action requise*, un ticket encore *À faire* est affiché *En cours*.
//
// Chaque groupe de tickets (À faire, En cours, Fait) se replie d'un clic sur son titre ; « Fait »
// est replié par défaut sauf dans un lot terminé. « Tout déplier / Tout replier » agit sur les lots.
//
// Tant que la vue est ouverte, le backend surveille `.scratch/` (voir chantier_watch.rs) et
// l'évènement `chantier-changed` fait relire le chantier, sans replier ni déplier les lots.
//
// File de tickets (voir QueuePanel.tsx et .scratch/file-chantier/spec.md) : clic sur le rond d'un
// ticket (l'ajoute, ou le retire s'il attend), « Ajouter à la file » (menu ▾ d'un ticket) et « Mettre le lot en file » (ligne d'un lot) ; le bloc File
// s'affiche en haut dès qu'elle contient un ticket. Files enregistrées illisibles : un avis avec
// « Réessayer » le remplace, et rien ne peut être mis en file.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { ArrowLeft, Ban, FolderX, TriangleAlert, Trash2, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Circle, CircleCheck, CircleDot, ClipboardList, FileText, GitBranchPlus, ListOrdered, ListPlus, MessageSquare, Play } from "lucide-react";
import { api, errorMessage, type Config, type Lot, type PendingPrompt, type ProjectInfo, type Stray, type Ticket, type TicketConvention } from "../../api";
import { colorStyle } from "../../util";
import { t } from "../../i18n";
import { confirmWarning } from "../../confirm";
import { worktreeNameError } from "../../pty";
import type { PromptRun } from "../../pendingPrompts";
import { ContextMenu, type MenuPosition } from "../../components/ContextMenu";
import { WorktreePrompt } from "../../components/Dialogs";
import { activityDisplay, useActivities, type Activity } from "../../activity";
import { ActivityDot } from "../../components/Activity";
import { groupOpenByDefault, lotProgress, lotState, sortLots, ticketGroups, ticketNumber, type GroupKey } from "./board";
import { ticketConversations, withLiveConversations } from "./links";
import { ticketLaunchId, ticketPrompt } from "./launch";
import { chantierTemplate, queueDefaults } from "./settings";
import { addLot, addTicket, canAdd, isWaiting, lotCandidates, newQueue, toggleTicket, type TicketQueue } from "./queue";
import { isQueueConversation, loadQueues, updateQueue, useQueue, useQueuesLoad } from "./queueStore";
import { QueuePanel } from "./QueuePanel";
import { reviewEnabled } from "../review/settings";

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
  /** Ouvre une conversation liée à un ticket. */
  onOpenConversation: (sessionId: string) => void;
  /** Titre d'une conversation (null : inconnue), pour le menu des conversations d'un ticket. */
  titleOf: (sessionId: string) => string | null;
  onBack: () => void;
  onError: (e: unknown) => void;
}

/** Action demandée sur un ticket : lancer, dans un worktree, en futur prompt, ou l'ajouter à la file. */
type LaunchMode = "now" | "worktree" | "prompt" | "addToQueue";

export function ChantierView({ project, name, color, config, promptRuns, onLaunch, onQueue, onOpenConversation, titleOf, onBack, onError }: Props) {
  // null : lecture en cours.
  const [lots, setLots] = useState<Lot[] | null>(null);
  // Dossiers de `.scratch/` qui ne sont pas des lots.
  const [strays, setStrays] = useState<Stray[]>([]);
  // Convention d'en-tête des tickets dans le projet (ADR 0011) ; null : inconnue.
  const [convention, setConvention] = useState<TicketConvention | null>(null);
  // Lots dépliés ou repliés à la main (par dossier) ; sinon, seuls les lots terminés sont repliés.
  const [toggled, setToggled] = useState<Map<string, boolean>>(new Map());
  // Groupes de tickets dépliés ou repliés à la main, par « dossier du lot + groupe ».
  const [groupToggled, setGroupToggled] = useState<Map<string, boolean>>(new Map());
  // Ticket dont on demande le nom du worktree.
  const [worktreeFor, setWorktreeFor] = useState<{ lot: Lot; ticket: Ticket } | null>(null);

  const path = project.path;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  // Lecture initiale (avec « Lecture… ») ou relecture après un changement (sans).
  const read = useCallback(
    (alive: () => boolean) => {
      if (!path) {
        setLots([]);
        setStrays([]);
        setConvention(null);
        return;
      }
      api
        .chantierRead(path)
        .then((l) => alive() && setLots(l))
        .catch((e) => {
          if (!alive()) return;
          setLots((prev) => prev ?? []);
          onErrorRef.current(e);
        });
      api
        .chantierStrays(path)
        .then((st) => alive() && setStrays(st))
        .catch(() => {});
      api
        .chantierConventionCheck(path)
        .then((c) => alive() && setConvention(c))
        .catch(() => {});
    },
    [path],
  );

  useEffect(() => {
    setLots(null);
    setStrays([]);
    setConvention(null);
    setToggled(new Map());
    setGroupToggled(new Map());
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

  // Tickets passés *En cours* par leur dernière conversation, puis ordre des lots.
  const activities = useActivities();
  const conversationsOf = useCallback((ticketPath: string) => ticketConversations(config, project.key, ticketPath), [config, project.key]);
  const shown = useMemo(() => {
    if (!lots) return null;
    const isLive = (id: string) => {
      const d = activityDisplay(activities.get(id));
      return d === "running" || d === "action";
    };
    return sortLots(withLiveConversations(lots, (path) => lastOf(conversationsOf(path)), isLive));
  }, [lots, activities, conversationsOf]);

  const openFile = (rel: string) => path && api.chantierOpen(path, rel).catch(onError);
  const isOpen = (lot: Lot) => toggled.get(lot.dir) ?? lotState(lot) !== "finished";
  // Specs seules : ni dépliables ni comptées dans le résumé.
  const boards = useMemo(() => (shown ?? []).filter((l) => lotState(l) !== "spec"), [shown]);
  const toggle = (lot: Lot) => setToggled((m) => new Map(m).set(lot.dir, !isOpen(lot)));
  const setAll = (open: boolean) => setToggled(new Map(boards.map((l) => [l.dir, open])));
  const allOpen = boards.length > 0 && boards.every(isOpen);
  const groupKey = (lot: Lot, g: GroupKey) => `${lot.dir}\n${g}`;
  const isGroupOpen = (lot: Lot, g: GroupKey) => groupToggled.get(groupKey(lot, g)) ?? groupOpenByDefault(lot, g);
  const toggleGroup = (lot: Lot, g: GroupKey) => setGroupToggled((m) => new Map(m).set(groupKey(lot, g), !isGroupOpen(lot, g)));

  // Totaux pour l'en-tête.
  const totals = useMemo(() => {
    const all = boards.map(lotProgress);
    return { lots: all.length, done: all.reduce((n, p) => n + p.done, 0), total: all.reduce((n, p) => n + p.total, 0) };
  }, [boards]);

  // Le watcher relit la vue ensuite ; on retire le dossier tout de suite pour ne pas attendre.
  const trashStray = async (stray: Stray) => {
    if (!path) return;
    const shownFiles = stray.files.slice(0, 10).join("\n");
    const more = stray.files.length > 10 ? "\n" + t("chantier.stray.moreFiles", { count: stray.files.length - 10 }) : "";
    const ok = await confirmWarning(t("chantier.stray.confirm", { dir: stray.dir, count: stray.files.length }) + (shownFiles ? "\n\n" + shownFiles + more : ""), t("chantier.stray.confirmTitle"), t("chantier.stray.trash"));
    if (!ok) return;
    try {
      await api.chantierTrashStray(path, stray.dir);
      setStrays((list) => list.filter((x) => x.dir !== stray.dir));
    } catch (e) {
      onError(e);
    }
  };

  // Tickets dont la ligne `Status:` n'est pas comprise : jamais vus comme finis (la file s'arrête).
  const unreadable = useMemo(() => (lots ?? []).flatMap((l) => l.tickets.filter((tk) => tk.unknownStatus)), [lots]);
  const [installing, setInstalling] = useState(false);
  const installConvention = async () => {
    if (!path) return;
    setInstalling(true);
    try {
      const done = await api.chantierConventionInstall(path);
      if (done.vcs.error) onError(done.vcs.error);
      setConvention(await api.chantierConventionCheck(path));
    } catch (e) {
      onError(e);
    } finally {
      setInstalling(false);
    }
  };

  const runOf = (ticket: Ticket): PromptRun | undefined => promptRuns[ticketLaunchId(project.key, ticket)];

  const queue = useQueue(project.key);
  const queuesLoad = useQueuesLoad();
  // Lecture échouée au démarrage : nouvel essai à l'ouverture de la vue (sans effet si elle a réussi).
  useEffect(() => void loadQueues(), []);
  const queueOptions = queue?.options ?? newQueue(queueDefaults(config)).options;
  const queueLot = (lot: Lot) => updateQueue(project.key, (q) => addLot(q ?? newQueue(queueDefaults(config)), lot));
  /**
   * Clic sur le rond d'un ticket. Le bloc File, au-dessus, grandit ou rétrécit : on compense le
   * défilement pour que les ronds restent sous la souris quand on en coche plusieurs.
   */
  const toggleQueued = (lot: Lot, ticket: Ticket, el: HTMLElement) => {
    const before = el.getBoundingClientRect().top;
    updateQueue(project.key, (q) => toggleTicket(q ?? newQueue(queueDefaults(config)), lot, ticket));
    requestAnimationFrame(() => {
      const list = el.closest(".chantier-body");
      if (list) list.scrollTop += el.getBoundingClientRect().top - before;
    });
  };
  const otherLiveConversations = () =>
    project.sessions.filter((s) => !s.worktree && activities.has(s.id) && !isQueueConversation(s.id)).length;
  const launch = async (lot: Lot, ticket: Ticket, mode: LaunchMode) => {
    if (mode === "prompt") {
      onQueue(ticketPrompt(chantierTemplate(config), lot, ticket));
      return;
    }
    if (mode === "addToQueue") {
      updateQueue(project.key, (q) => addTicket(q ?? newQueue(queueDefaults(config)), lot, ticket));
      return;
    }
    if (isBlocked(ticket)) {
      const ok = await confirmWarning(t("chantier.launch.blockedConfirm", { numbers: ticket.blockedBy.map(ticketNumber).join(", ") }), t("chantier.launch.blockedTitle"), t("chantier.launch.launchAnyway"));
      if (!ok) return;
    }
    if (mode === "worktree") setWorktreeFor({ lot, ticket });
    else onLaunch(ticketPrompt(chantierTemplate(config), lot, ticket, ticketLaunchId(project.key, ticket)));
  };

  return (
    <main className="main chantier-view">
      <header className="project-header" style={colorStyle(color)}>
        <button className="link-btn chantier-back" onClick={onBack} title={t("chantier.view.backToProjectHint", { project: name })}>
          <ArrowLeft size={13} /> {t("chantier.view.backToProject", { project: name })}
        </button>
        <div className="project-title">
          <h2>
            <ClipboardList size={18} className="chantier-view-icon" aria-hidden /> {t("chantier.view.title", { project: name })}
          </h2>
        </div>
        <div className="chantier-toolbar">
          <span className="muted" title={t("chantier.view.intro")}>
            {boards.length > 0 ? t("chantier.view.summary", { lots: totals.lots, done: totals.done, total: totals.total }) : t("chantier.view.intro")}
          </span>
          {boards.length > 0 && (
            <button className="btn ghost small" onClick={() => setAll(!allOpen)}>
              {allOpen ? <ChevronsDownUp size={13} /> : <ChevronsUpDown size={13} />} {allOpen ? t("chantier.view.collapseAll") : t("chantier.view.expandAll")}
            </button>
          )}
        </div>
      </header>
      <div className="session-list chantier-body">
        {((convention && convention.state !== "current") || unreadable.length > 0) && (
          <ConventionNotice convention={convention} unreadable={unreadable} installing={installing} onInstall={() => void installConvention()} onOpenFile={openFile} />
        )}
        {queuesLoad.error !== null && (
          <section className="chantier-notice">
            <div className="chantier-notice-row" role="alert">
              <TriangleAlert size={14} className="chantier-notice-icon" aria-hidden />
              <span>
                {errorMessage(queuesLoad.error)} {t("chantier.queue.loadBlocked")}
              </span>
              <button className="btn small" onClick={() => void loadQueues()}>
                {t("chantier.queue.loadRetry")}
              </button>
            </div>
          </section>
        )}
        {queue && queue.items.length > 0 && (
          <QueuePanel
            projectKey={project.key}
            path={path}
            queue={queue}
            lots={lots}
            activities={activities}
            reviewEnabled={reviewEnabled(config)}
            otherLiveConversations={otherLiveConversations}
            onOpenFile={openFile}
            onOpenConversation={onOpenConversation}
          />
        )}
        {shown === null ? (
          <p className="muted">{t("chantier.view.loading")}</p>
        ) : shown.length === 0 && strays.length === 0 ? (
          <p className="muted">{t("chantier.view.empty")}</p>
        ) : (
          shown.map((lot) =>
            lotState(lot) === "spec" ? (
              <SpecBlock key={lot.dir} lot={lot} onOpenFile={openFile} />
            ) : (
              <LotBlock
                key={lot.dir}
                lot={lot}
                open={isOpen(lot)}
                onToggle={() => toggle(lot)}
                isGroupOpen={(g) => isGroupOpen(lot, g)}
                onToggleGroup={(g) => toggleGroup(lot, g)}
                onOpenFile={openFile}
                canLaunch={!!path}
                canQueue={!!path && queuesLoad.ready}
                runOf={runOf}
                queue={queue}
                queueCount={lotCandidates(queue, lot, queueOptions).length}
                onQueueLot={() => queueLot(lot)}
                onLaunch={(ticket, mode) => void launch(lot, ticket, mode)}
                onToggleQueued={(ticket, el) => toggleQueued(lot, ticket, el)}
                conversationsOf={conversationsOf}
                activities={activities}
                titleOf={titleOf}
                onOpenConversation={onOpenConversation}
              />
            ),
          )
        )}
        {shown !== null && strays.length > 0 && <StrayList strays={strays} onTrash={(st) => void trashStray(st)} />}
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

const lastOf = (ids: string[]): string | undefined => ids[ids.length - 1];

/** Bloqué au sens de l'affichage : un ticket fait ou `wontfix` ne l'est plus. */
const isBlocked = (tk: Ticket) => tk.blocked && tk.group !== "done" && tk.group !== "wontfix";

interface TicketActions {
  onOpenFile: (rel: string) => void;
  canLaunch: boolean;
  /** Files lues : un ticket peut être mis en file. */
  canQueue: boolean;
  /** File de tickets du projet (undefined : aucune). */
  queue: TicketQueue | undefined;
  runOf: (ticket: Ticket) => PromptRun | undefined;
  onLaunch: (ticket: Ticket, mode: LaunchMode) => void;
  /** Ajoute le ticket à la file, ou l'en retire ; `el` : le rond cliqué. */
  onToggleQueued: (ticket: Ticket, el: HTMLElement) => void;
  conversationsOf: (ticketPath: string) => string[];
  activities: ReadonlyMap<string, Activity>;
  titleOf: (sessionId: string) => string | null;
  onOpenConversation: (sessionId: string) => void;
}

interface LotProps {
  lot: Lot;
  /** Tickets que « Mettre le lot en file » ajouterait. */
  queueCount: number;
  onQueueLot: () => void;
  open: boolean;
  onToggle: () => void;
  isGroupOpen: (g: GroupKey) => boolean;
  onToggleGroup: (g: GroupKey) => void;
}

/** Dossiers sans spec ni ticket, à mettre à la Corbeille. */
/**
 * Convention d'en-tête des tickets absente ou ancienne (ADR 0011), et tickets au statut illisible :
 * sans format commun, un ticket fini peut ne pas être reconnu et arrêter la file.
 */
function ConventionNotice({
  convention,
  unreadable,
  installing,
  onInstall,
  onOpenFile,
}: {
  convention: TicketConvention | null;
  unreadable: Ticket[];
  installing: boolean;
  onInstall: () => void;
  onOpenFile: (rel: string) => void;
}) {
  const missing = convention && convention.state !== "current" ? convention : null;
  return (
    <section className="chantier-notice">
      {missing && (
        <div className="chantier-notice-row">
          <TriangleAlert size={14} className="chantier-notice-icon" aria-hidden />
          <span>{missing.state === "missing" ? t("chantier.convention.missing") : t("chantier.convention.outdated", { path: missing.path })}</span>
          <button className="btn small" disabled={installing} onClick={onInstall} title={t("chantier.convention.installHint")}>
            {missing.state === "missing" ? t("chantier.convention.install", { path: missing.path }) : t("chantier.convention.update")}
          </button>
        </div>
      )}
      {unreadable.length > 0 && (
        <div className="chantier-notice-row">
          <TriangleAlert size={14} className="chantier-notice-icon" aria-hidden />
          <span>{t("chantier.convention.unreadable", { count: unreadable.length })}</span>
          <span className="chantier-notice-tickets">
            {unreadable.map((tk) => (
              <button key={tk.path} className="link-btn" title={`Status: ${tk.status ?? ""}`} onClick={() => onOpenFile(tk.path)}>
                {tk.path.split("/").pop()}
              </button>
            ))}
          </span>
        </div>
      )}
    </section>
  );
}

function StrayList({ strays, onTrash }: { strays: Stray[]; onTrash: (stray: Stray) => void }) {
  return (
    <section className="chantier-strays">
      <div className="chantier-strays-title" title={t("chantier.stray.hint")}>
        {t("chantier.stray.title")} <span className="count">{strays.length}</span>
      </div>
      {strays.map((st) => (
        <div key={st.dir} className="chantier-stray" title={st.files.join("\n")}>
          <FolderX size={14} />
          <span className="chantier-stray-dir">{st.dir}</span>
          <span className="muted">{t("chantier.stray.files", { count: st.files.length })}</span>
          <button className="btn ghost small chantier-stray-trash" onClick={() => onTrash(st)}>
            <Trash2 size={12} /> {t("chantier.stray.trash")}
          </button>
        </div>
      ))}
    </section>
  );
}

/** Lot sans ticket : sa spec seule, une ligne qui l'ouvre (le backend ne garde un tel lot que s'il a une spec). */
function SpecBlock({ lot, onOpenFile }: { lot: Lot; onOpenFile: (rel: string) => void }) {
  return (
    <section className="chantier-lot spec">
      <button className="chantier-lot-head chantier-spec-head" title={lot.spec ?? lot.dir} disabled={!lot.spec} onClick={() => lot.spec && onOpenFile(lot.spec)}>
        <FileText size={14} />
        <span className="chantier-lot-title">{lot.title}</span>
        <span className="chantier-kind">{t("chantier.lot.specOnly")}</span>
      </button>
    </section>
  );
}

function LotBlock({ lot, queueCount, onQueueLot, open, onToggle, isGroupOpen, onToggleGroup, ...actions }: LotProps & TicketActions) {
  const progress = lotProgress(lot);
  const state = lotState(lot);
  const percent = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  const groups = ticketGroups(lot);
  const group = (g: GroupKey, label: string) => (
    <TicketGroup kind={g} label={label} tickets={groups[g]} open={isGroupOpen(g)} onToggle={() => onToggleGroup(g)} {...actions} />
  );
  return (
    <section className={"chantier-lot " + state}>
      <div className="chantier-lot-head" onClick={onToggle} title={open ? t("common.collapse") : t("common.expand")}>
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span className="chantier-lot-title">{lot.title}</span>
        {lot.kind === "phase" && <span className="chantier-kind">{t("chantier.lot.phase")}</span>}
        {groups.inProgress.length > 0 && <span className="chantier-pill inProgress">{t("chantier.lot.inProgressCount", { count: groups.inProgress.length })}</span>}
        {groups.todo.length > 0 && <span className="chantier-pill todo">{t("chantier.lot.todoCount", { count: groups.todo.length })}</span>}
        <span className="chantier-progress" title={lot.dir}>
          <span className="chantier-bar">
            <span className="chantier-bar-fill" style={{ width: `${percent}%` }} />
          </span>
          <span className="chantier-progress-text">{t("chantier.lot.progress", { done: progress.done, total: progress.total })}</span>
        </span>
        {queueCount > 0 && actions.canQueue && (
          <button
            className="icon-btn bare chantier-spec chantier-queue-lot-btn"
            title={t("chantier.queue.addLotHint", { count: queueCount })}
            aria-label={t("chantier.queue.addLot")}
            onClick={(e) => {
              e.stopPropagation();
              onQueueLot();
            }}
          >
            <ListOrdered size={14} />
          </button>
        )}
        {lot.spec && (
          <button
            className="icon-btn bare chantier-spec"
            title={t("chantier.lot.openSpec")}
            aria-label={t("chantier.lot.openSpec")}
            onClick={(e) => {
              e.stopPropagation();
              actions.onOpenFile(lot.spec!);
            }}
          >
            <FileText size={14} />
          </button>
        )}
      </div>
      {open && (
        <div className="chantier-lot-body">
          {group("inProgress", t("chantier.group.inProgress"))}
          {group("todo", t("chantier.group.todo"))}
          {group("done", t("chantier.group.done"))}
        </div>
      )}
    </section>
  );
}

function TicketGroup({
  kind,
  label,
  tickets,
  open,
  onToggle,
  ...actions
}: { kind: GroupKey; label: string; tickets: Ticket[]; open: boolean; onToggle: () => void } & TicketActions) {
  if (tickets.length === 0) return null;
  return (
    <div className={"chantier-group " + kind}>
      <button className="chantier-group-title" onClick={onToggle} title={open ? t("common.collapse") : t("common.expand")} aria-expanded={open}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        {label} <span className="count">{tickets.length}</span>
      </button>
      {open && (
        <div className="chantier-tickets">
          {tickets.map((tk) => (
            <TicketRow key={tk.path} ticket={tk} {...actions} />
          ))}
        </div>
      )}
    </div>
  );
}

function TicketIcon({ ticket: tk }: { ticket: Ticket }) {
  if (tk.group === "wontfix") return <Ban size={14} className="chantier-ticket-icon wontfix" />;
  if (tk.group === "done") return <CircleCheck size={14} className="chantier-ticket-icon done" />;
  if (tk.group === "inProgress") return <CircleDot size={14} className="chantier-ticket-icon inProgress" />;
  return <Circle size={14} className="chantier-ticket-icon todo" />;
}

function TicketRow({ ticket: tk, onOpenFile, canLaunch, canQueue, runOf, onLaunch, onToggleQueued, queue, ...conv }: { ticket: Ticket } & TicketActions) {
  const [menuAt, setMenuAt] = useState<MenuPosition | null>(null);
  const run = runOf(tk);
  const launching = run?.status === "launching";
  const inQueue = queue?.items.some((it) => it.ticket === tk.path && (it.state === "waiting" || it.state === "running"));
  const waiting = isWaiting(queue, tk);
  const toggleLabel = waiting ? t("chantier.queue.item.remove") : t("chantier.queue.addTicket");
  const pick = (mode: LaunchMode) => {
    setMenuAt(null);
    onLaunch(tk, mode);
  };
  return (
    <div className={"chantier-ticket " + tk.group + (launching || menuAt ? " active" : "")}>
      {canQueue && (waiting || canAdd(queue, tk)) ? (
        <button
          className={"chantier-ticket-select" + (waiting ? " on" : "")}
          title={toggleLabel}
          aria-label={toggleLabel}
          aria-pressed={waiting}
          onClick={(e) => onToggleQueued(tk, e.currentTarget)}
        >
          <TicketIcon ticket={tk} />
        </button>
      ) : (
        <TicketIcon ticket={tk} />
      )}
      <span className="chantier-ticket-number">{ticketNumber(tk.number)}</span>
      <button className="link-btn chantier-ticket-title" title={tk.path} onClick={() => onOpenFile(tk.path)}>
        {tk.title}
      </button>
      {tk.unknownStatus && tk.status && <span className="chantier-status">{tk.status}</span>}
      {tk.group === "wontfix" && <span className="chantier-status">wontfix</span>}
      {inQueue && (
        <span className="chantier-status chantier-in-queue" title={t("chantier.queue.inQueueHint")}>
          <ListOrdered size={11} /> {t("chantier.queue.inQueue")}
        </span>
      )}
      {isBlocked(tk) && <span className="chantier-blocked">{t("chantier.ticket.blockedBy", { numbers: tk.blockedBy.map(ticketNumber).join(", ") })}</span>}
      <TicketConversations ids={conv.conversationsOf(tk.path)} {...conv} />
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
          <button className="menu-item" onClick={() => pick("prompt")}>
            <ListPlus size={13} /> {t("chantier.launch.queue")}
          </button>
          {canQueue && canAdd(queue, tk) && (
            <button className="menu-item" onClick={() => pick("addToQueue")}>
              <ListOrdered size={13} /> {t("chantier.queue.addTicket")}
            </button>
          )}
        </ContextMenu>
      )}
    </div>
  );
}

/**
 * Conversations liées à un ticket : pastille d'état de la dernière (clic : l'ouvrir) et, s'il y
 * en a plusieurs, un menu qui les liste de la plus récente à la plus ancienne.
 */
function TicketConversations({
  ids,
  activities,
  titleOf,
  onOpenConversation,
}: { ids: string[] } & Pick<TicketActions, "activities" | "titleOf" | "onOpenConversation">) {
  const [menuAt, setMenuAt] = useState<MenuPosition | null>(null);
  const latest = lastOf(ids);
  if (!latest) return null;
  const label = (id: string) => titleOf(id) ?? t("chantier.conversation.unknown");
  const open = (id: string) => {
    setMenuAt(null);
    onOpenConversation(id);
  };
  return (
    <span className="chantier-conv">
      <button
        className="btn small chantier-conv-main"
        title={t("chantier.conversation.open", { title: label(latest) })}
        onClick={() => open(latest)}
      >
        <ActivityDot activity={activities.get(latest)} compact />
        <MessageSquare size={12} />
      </button>
      {ids.length > 1 && (
        <button
          className="btn small chantier-conv-more"
          title={t("chantier.conversation.history", { count: ids.length })}
          aria-label={t("chantier.conversation.history", { count: ids.length })}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenuAt({ x: r.right - 260, y: r.bottom + 2 });
          }}
        >
          {ids.length}
          <ChevronDown size={11} />
        </button>
      )}
      {menuAt && (
        <ContextMenu at={menuAt} onClose={() => setMenuAt(null)}>
          {[...ids].reverse().map((id, i) => (
            <button key={id} className="menu-item chantier-conv-item" onClick={() => open(id)}>
              <ActivityDot activity={activities.get(id)} />
              <span className="chantier-conv-title">{label(id)}</span>
              {i === 0 && <span className="chantier-status">{t("chantier.conversation.latest")}</span>}
            </button>
          ))}
        </ContextMenu>
      )}
    </span>
  );
}

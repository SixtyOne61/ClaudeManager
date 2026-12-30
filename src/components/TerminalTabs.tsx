// Onglets des conversations ouvertes dans le terminal intégré. Le premier onglet ramène à la
// vue principale (projet ou hub sélectionné dans la barre latérale).
// La barre d'onglets et les terminaux sont séparés : la barre s'affiche au-dessus de la
// vue courante, les terminaux restent tous montés (seul l'onglet actif est visible).
// Quand chaque onglet a un groupe (réglage « Regrouper les onglets », calculé dans App.tsx),
// les onglets sont rangés côte à côte par hub ou par projet, avec un liseré de sa couleur en haut ;
// un groupe se déplace d'un bloc par glisser-déposer. Sans regroupement, chaque onglet se
// déplace seul.

import { memo, useCallback, useMemo, useState } from "react";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type Modifier } from "@dnd-kit/core";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { BookOpen, CalendarClock, ClipboardList, Coffee, Copy, FileDown, FolderKanban, Hourglass, Moon, Network, SquareTerminal, X, type LucideIcon } from "lucide-react";
import { ChangesMenuItem } from "./ChangesMenuItem";
import { ErrorBoundary } from "./ErrorBoundary";
import { ContextMenu, type MenuPosition } from "./ContextMenu";
import { TerminalView, type TerminalActions } from "./TerminalView";
import { ActivityDot } from "./Activity";
import { awaitsBackground, useActivities } from "../activity";
import { useAsleep } from "../sleep";
import type { SearchFocus } from "./GlobalSearch";
import type { CheckDrift, ProjectCheck } from "../api";
import type { SuggestionActionHandler } from "./Suggestions";
import type { ColdInfo, Suggestion } from "../suggestions";
import type { HandoffLineage } from "../handoff";
import { t as tr, type MessageKey } from "../i18n";
import { groupTabs, type TabGroup } from "../tabGroups";
import { tabShortcutLabel } from "../tabShortcuts";

/** Une conversation ouverte dans le terminal intégré. */
export interface OpenTerminal {
  sessionId: string;
  cwd: string;
  title: string;
  /** Nouvelle conversation créée par l'app : lancée avec `--session-id`. */
  isNew?: boolean;
  /** Rouvert au démarrage et pas encore lancé : en veille jusqu'à son affichage (voir src/openTabs.ts). */
  restored?: boolean;
}

/** Onglet de la barre, avec son groupe quand les onglets sont regroupés (voir les réglages). */
export type TabInfo = OpenTerminal & { group?: TabGroup };

/** Glissement d'un groupe limité à l'axe horizontal de la barre. */
const horizontalOnly: Modifier = ({ transform }) => ({ ...transform, y: 0 });

/** Groupe d'onglets déplaçable par glisser-déposer (n'importe où sur le groupe). */
function SortableTabGroup({ group, children }: { group: TabGroup; children: React.ReactNode }) {
  const s = useSortable({ id: group.key });
  return (
    <div
      ref={s.setNodeRef}
      {...s.attributes}
      {...s.listeners}
      className={"terminal-tab-group" + (s.isDragging ? " dragging" : "")}
      role="group"
      aria-label={tr(group.kind === "hub" ? "conversation.tabs.groupHub" : "conversation.tabs.groupProject", { name: group.name })}
      style={{
        ...(group.color ? { "--group-color": group.color } : {}),
        transform: CSS.Translate.toString(s.transform),
        transition: s.transition,
      } as React.CSSProperties}
    >
      {children}
    </div>
  );
}

/** Onglet seul déplaçable par glisser-déposer (onglets non regroupés). */
function SortableTab({ id, children }: { id: string; children: React.ReactNode }) {
  const s = useSortable({ id });
  return (
    <div
      ref={s.setNodeRef}
      {...s.attributes}
      {...s.listeners}
      role="presentation"
      className={"terminal-tab-slot" + (s.isDragging ? " dragging" : "")}
      style={{ transform: CSS.Translate.toString(s.transform), transition: s.transition }}
    >
      {children}
    </div>
  );
}

type HomeView = "project" | "hub" | "chantier" | "skills" | "scheduledTasks";

/** Premier onglet, selon la vue vers laquelle il ramène. */
const HOME: Record<HomeView, { Icon: LucideIcon; label: MessageKey; title: MessageKey }> = {
  project: { Icon: FolderKanban, label: "conversation.tabs.projects", title: "conversation.tabs.backToProject" },
  hub: { Icon: Network, label: "conversation.tabs.hub", title: "conversation.tabs.backToHub" },
  chantier: { Icon: ClipboardList, label: "chantier.entry.open", title: "chantier.view.backTo" },
  skills: { Icon: BookOpen, label: "sidebar.header.skills", title: "conversation.tabs.backToSkills" },
  scheduledTasks: { Icon: CalendarClock, label: "scheduledTasks.view.title", title: "scheduledTasks.view.backTo" },
};

interface BarProps {
  terminals: TabInfo[];
  /** Vue principale vers laquelle ramène le premier onglet. */
  home?: HomeView;
  /** Conversation affichée, ou null quand c'est la vue principale (projet, hub…) qui est affichée. */
  active: string | null;
  onSelect: (tab: string | null) => void;
  onClose: (t: OpenTerminal) => void;
  /** « Exporter en Markdown… » (menu contextuel d'un onglet). */
  onExport?: (t: OpenTerminal) => void;
  /** « Dupliquer » (menu contextuel d'un onglet), proposé si `canDuplicate` l'accepte (conversation qui a un fichier). */
  onDuplicate?: (t: OpenTerminal) => void;
  canDuplicate?: (t: OpenTerminal) => boolean;
  /** « Changements » (menu contextuel d'un onglet), absent sans git. */
  onChanges?: (t: OpenTerminal) => void;
  /** Groupe d'onglets `from` glissé à la place du groupe `to` (onglets regroupés). */
  onMoveGroup?: (from: string, to: string) => void;
  /** Onglet `from` glissé à la place de l'onglet `to` (onglets non regroupés). */
  onMoveTab?: (from: string, to: string) => void;
  /** « Garder éveillé » (menu contextuel d'un onglet) : conversations concernées et bascule. */
  isKeptAwake?: (sessionId: string) => boolean;
  onToggleKeepAwake?: (t: OpenTerminal) => void;
  /** Placé à droite des onglets (rappel « Skills proposés ») ; affiche la barre même sans onglet. */
  extra?: React.ReactNode;
}

export function TerminalTabBar({ terminals, home = "project", active, onSelect, onClose, onExport, onDuplicate, canDuplicate, onChanges, onMoveGroup, onMoveTab, isKeptAwake, onToggleKeepAwake, extra }: BarProps) {
  // État de chaque conversation ouverte : pastille dans son onglet.
  const activities = useActivities();
  const asleep = useAsleep();
  // Menu contextuel ouvert sur un onglet.
  const [menu, setMenu] = useState<{ at: MenuPosition; tab: OpenTerminal } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Un léger déplacement avant de glisser : un simple clic sélectionne toujours l'onglet.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  if (terminals.length === 0 && !extra) return null;
  const switchHint = tr("conversation.tabs.switchHint", { next: tabShortcutLabel("next"), previous: tabShortcutLabel("previous") });
  const renderTab = (t: TabInfo) => (
    <div
      key={t.sessionId}
      role="tab"
      aria-selected={active === t.sessionId}
      className={"terminal-tab" + (active === t.sessionId ? " active" : "")}
      onClick={() => onSelect(t.sessionId)}
      // Clic molette : ferme l'onglet. La barre défile (overflow-x), donc sans preventDefault
      // l'appui molette y lance le défilement automatique et le clic n'arrive jamais.
      onMouseDown={(e) => e.button === 1 && e.preventDefault()}
      onAuxClick={(e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        onClose(t);
      }}
      onContextMenu={
        onExport || onDuplicate || onChanges || onToggleKeepAwake
          ? (e) => {
              e.preventDefault();
              setMenu({ at: { x: e.clientX, y: e.clientY }, tab: t });
            }
          : undefined
      }
      title={
        t.group
          ? `${t.title}\n${tr(t.group.kind === "hub" ? "conversation.tabs.groupHub" : "conversation.tabs.groupProject", { name: t.group.name })}\n${t.cwd}\n${switchHint}`
          : `${t.title}\n${t.cwd}\n${switchHint}`
      }
    >
      <SquareTerminal size={14} />
      {asleep.has(t.sessionId) ? (
        <span className="terminal-tab-asleep" title={tr("conversation.tabs.asleep")}>
          <Moon size={11} />
        </span>
      ) : (
        <ActivityDot activity={activities.get(t.sessionId)} compact />
      )}
      {!asleep.has(t.sessionId) && awaitsBackground(activities.get(t.sessionId)) && (
        <span className="terminal-tab-asleep" title={tr("conversation.tabs.awaitingBackground")}>
          <Hourglass size={11} />
        </span>
      )}
      {isKeptAwake?.(t.sessionId) && (
        <span className="terminal-tab-asleep" title={tr("conversation.tabs.keptAwake")}>
          <Coffee size={11} />
        </span>
      )}
      <span className="terminal-tab-title">{t.title}</span>
      <button
        className="icon-btn bare"
        // Le raccourci ferme l'onglet affiché : indiqué sur lui seul.
        title={active === t.sessionId ? `${tr("common.close")} (${tabShortcutLabel("close")})` : tr("common.close")}
        onClick={(e) => {
          e.stopPropagation();
          onClose(t);
        }}
      >
        <X size={12} />
      </button>
    </div>
  );
  const homeTab = HOME[home];
  const grouped = terminals.every((t) => t.group) ? groupTabs(terminals) : null;
  return (
    <div className="terminal-tabs" role="tablist">
      <button
        className={"terminal-tab home" + (active === null ? " active" : "")}
        onClick={() => onSelect(null)}
        title={terminals.length > 0 ? `${tr(homeTab.title)}\n${switchHint}` : tr(homeTab.title)}
      >
        <homeTab.Icon size={14} /> {tr(homeTab.label)}
      </button>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        modifiers={[horizontalOnly]}
        onDragEnd={({ active, over }: DragEndEvent) => {
          if (!over || active.id === over.id) return;
          if (grouped) onMoveGroup?.(String(active.id), String(over.id));
          else onMoveTab?.(String(active.id), String(over.id));
        }}
      >
        {grouped ? (
          <SortableContext items={grouped.map((g) => g.group.key)} strategy={horizontalListSortingStrategy}>
            {grouped.map(({ group, tabs }) => (
              <SortableTabGroup key={group.key} group={group}>
                {tabs.map(renderTab)}
              </SortableTabGroup>
            ))}
          </SortableContext>
        ) : (
          <SortableContext items={terminals.map((t) => t.sessionId)} strategy={horizontalListSortingStrategy}>
            {terminals.map((t) => (
              <SortableTab key={t.sessionId} id={t.sessionId}>
                {renderTab(t)}
              </SortableTab>
            ))}
          </SortableContext>
        )}
      </DndContext>
      {extra && <span className="terminal-tabs-extra">{extra}</span>}
      {menu && (
        <ContextMenu at={menu.at} onClose={closeMenu}>
          {onDuplicate && (canDuplicate?.(menu.tab) ?? true) && (
            <button className="menu-item" role="menuitem" onClick={() => onDuplicate(menu.tab)}>
              <Copy size={13} /> {tr("conversation.duplicate.menu")}
            </button>
          )}
          {onExport && (
            <button className="menu-item" role="menuitem" onClick={() => onExport(menu.tab)}>
              <FileDown size={13} /> {tr("conversation.export.menu")}
            </button>
          )}
          {onChanges && <ChangesMenuItem cwd={menu.tab.cwd} onOpen={() => onChanges(menu.tab)} />}
          {onToggleKeepAwake && (
            <button className="menu-item" role="menuitem" onClick={() => onToggleKeepAwake(menu.tab)}>
              <Coffee size={13} />{" "}
              {tr(isKeptAwake?.(menu.tab.sessionId) ? "conversation.tabs.stopKeepAwake" : "conversation.tabs.keepAwake")}
            </button>
          )}
        </ContextMenu>
      )}
    </div>
  );
}

/**
 * Actions des conversations ouvertes, fournies par App.tsx : un seul objet stable, pour que
 * chaque terminal (mémorisé) ne se redessine que si ce qui le concerne change.
 */
export interface ConversationHost {
  close: (t: OpenTerminal) => void;
  /** Onglet rouvert au démarrage, affiché pour la première fois : `claude` peut-il être lancé ? */
  mayWake: (t: OpenTerminal) => Promise<boolean>;
  /** `claude` a démarré dans le terminal. */
  started: (t: OpenTerminal) => void;
  dismissSuggestion: (s: Suggestion) => void;
  suggestionActions: Partial<Record<string, SuggestionActionHandler>>;
  handoff: (sessionId: string) => void;
  checkSkill: (t: OpenTerminal) => void;
  openConversation: (sessionId: string) => void;
  typing: (sessionId: string, cold: ColdInfo | null) => void;
  review: (t: OpenTerminal, agent: string | null) => Promise<void>;
  manageReviewers: (t: OpenTerminal, create: boolean) => void;
  openChecksSettings: (t: OpenTerminal) => void;
  autoFix: (t: OpenTerminal) => ReturnType<TerminalActions["autoFix"]>;
  activateChecks: (projectKey: string, items: ProjectCheck[]) => void;
  answerDrifts: (sessionId: string, projectKey: string, drifts: CheckDrift[], accepted: ReadonlySet<string>) => void;
  askChecks: (projectKey: string) => void;
  openTurn: (t: OpenTerminal, turn: number) => void;
  openReview: (authorId: string) => void;
  openReviewer: (reviewerId: string, cwd: string) => void;
  addPrompt: (sessionId: string) => void;
  /** Vue Chantier du projet de la conversation. */
  openBoard: (sessionId: string) => void;
  muteCacheAlert: (sessionId: string) => void;
}

/** Ce qui change d'une conversation à l'autre (voir TerminalView.tsx). */
interface ConversationState {
  lineage: HandoffLineage;
  sleepAfterMs: number | null;
  cacheAlertPercent: number | null;
  /** Le projet a un chantier (bouton « Chantier »). */
  board: boolean;
}

interface StackProps {
  terminals: OpenTerminal[];
  active: string | null;
  focus: SearchFocus | null;
  host: ConversationHost;
  stateOf: (sessionId: string) => ConversationState;
  /** Modules activés : Review (`/pair-review`) et Skills (`/kill-and-check-skill`). */
  review: boolean;
  checkSkill: boolean;
  permissionCards: boolean;
  /** Taille du texte du terminal intégré. */
  fontSize: number;
}

export function TerminalStack({ terminals, active, focus, host, stateOf, review, checkSkill, permissionCards, fontSize }: StackProps) {
  return (
    <div className="terminal-stack" style={{ display: active ? undefined : "none" }}>
      {terminals.map((t) => {
        const s = stateOf(t.sessionId);
        return (
          <ErrorBoundary key={t.sessionId} scope="tab" hidden={active !== t.sessionId}>
          <TerminalSlot
            term={t}
            active={active === t.sessionId}
            focus={focus?.sessionId === t.sessionId ? focus : null}
            host={host}
            review={review}
            checkSkill={checkSkill}
            permissionCards={permissionCards}
            fontSize={fontSize}
            parent={s.lineage.parent}
            successor={s.lineage.successor}
            sleepAfterMs={s.sleepAfterMs}
            cacheAlertPercent={s.cacheAlertPercent}
            board={s.board}
          />
          </ErrorBoundary>
        );
      })}
    </div>
  );
}

type SlotProps = Omit<StackProps, "terminals" | "active" | "stateOf"> &
  Omit<ConversationState, "lineage"> &
  HandoffLineage & { term: OpenTerminal; active: boolean };

const sameLink = (a: HandoffLineage["parent"], b: HandoffLineage["parent"]) => a === b || (!!a && !!b && a.id === b.id && a.title === b.title);

/** Un terminal, redessiné seulement si ses propres données changent. */
const TerminalSlot = memo(
  function TerminalSlot({ term, active, focus, host, review, checkSkill, permissionCards, fontSize, parent, successor, sleepAfterMs, cacheAlertPercent, board }: SlotProps) {
    const id = term.sessionId;
    const lineage = useMemo(() => ({ parent, successor }), [parent, successor]);
    const on = useMemo<TerminalActions>(
      () => ({
        close: () => host.close(term),
        mayWake: () => host.mayWake(term),
        started: () => host.started(term),
        dismissSuggestion: host.dismissSuggestion,
        suggestionActions: host.suggestionActions,
        handoff: () => host.handoff(id),
        checkSkill: checkSkill ? () => host.checkSkill(term) : undefined,
        openConversation: host.openConversation,
        typing: (cold: ColdInfo | null) => host.typing(id, cold),
        review: review ? (agent: string | null) => host.review(term, agent) : undefined,
        manageReviewers: (create: boolean) => host.manageReviewers(term, create),
        openChecksSettings: () => host.openChecksSettings(term),
        autoFix: () => host.autoFix(term),
        activateChecks: host.activateChecks,
        answerDrifts: (projectKey, drifts, accepted) => host.answerDrifts(id, projectKey, drifts, accepted),
        askChecks: host.askChecks,
        openTurn: (turn: number) => host.openTurn(term, turn),
        openReview: host.openReview,
        openReviewer: host.openReviewer,
        addPrompt: () => host.addPrompt(id),
        board: board ? () => host.openBoard(id) : undefined,
        muteCacheAlert: () => host.muteCacheAlert(id),
      }),
      [host, term, id, checkSkill, review, board],
    );
    const options = useMemo(
      () => ({ sleepAfterMs, cacheAlertPercent, permissionCards, fontSize }),
      [sleepAfterMs, cacheAlertPercent, permissionCards, fontSize],
    );
    return <TerminalView term={term} active={active} focus={focus} lineage={lineage} on={on} options={options} />;
  },
  (a, b) => {
    const keys = Object.keys(a) as (keyof SlotProps)[];
    return keys.every((k) => (k === "parent" || k === "successor" ? sameLink(a[k], b[k]) : a[k] === b[k]));
  },
);

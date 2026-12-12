// Onglets des conversations ouvertes dans le terminal intégré. Le premier onglet ramène à la
// vue principale (projet ou hub sélectionné dans la barre latérale).
// La barre d'onglets et les terminaux sont séparés : la barre s'affiche au-dessus de la
// vue courante, les terminaux restent tous montés (seul l'onglet actif est visible).
// Quand chaque onglet a un groupe (réglage « Regrouper les onglets », calculé dans App.tsx),
// les onglets sont rangés côte à côte par hub ou par projet, avec un liseré de sa couleur en haut ;
// un groupe se déplace d'un bloc par glisser-déposer. Sans regroupement, chaque onglet se
// déplace seul.

import { useCallback, useState } from "react";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type Modifier } from "@dnd-kit/core";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ClipboardList, Coffee, Copy, FileDown, FolderKanban, Hourglass, Moon, Network, SquareTerminal, X } from "lucide-react";
import { ContextMenu, type MenuPosition } from "./ContextMenu";
import { TerminalView } from "./TerminalView";
import { ActivityDot } from "./Activity";
import { awaitsBackground, useActivities } from "../activity";
import { useAsleep } from "../sleep";
import type { SearchFocus } from "./GlobalSearch";
import type { SuggestionActionHandler } from "./Suggestions";
import type { ColdInfo, Suggestion } from "../suggestions";
import type { HandoffLineage } from "../handoff";
import { t as tr } from "../i18n";
import { groupTabs, type TabGroup } from "../tabGroups";

/** Une conversation ouverte dans le terminal intégré. */
export interface OpenTerminal {
  sessionId: string;
  cwd: string;
  title: string;
  /** Nouvelle conversation créée par l'app : lancée avec `--session-id`. */
  isNew?: boolean;
}

/** Onglet de la barre, avec son groupe quand les onglets sont regroupés (voir les réglages). */
export type TabInfo = OpenTerminal & { group?: TabGroup };
export type { TabGroup };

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

interface BarProps {
  terminals: TabInfo[];
  /** Vue principale vers laquelle ramène le premier onglet. */
  home?: "project" | "hub" | "chantier";
  /** Conversation affichée, ou null quand c'est la vue principale (projet, hub…) qui est affichée. */
  active: string | null;
  onSelect: (tab: string | null) => void;
  onClose: (t: OpenTerminal) => void;
  /** « Exporter en Markdown… » (menu contextuel d'un onglet). */
  onExport?: (t: OpenTerminal) => void;
  /** « Dupliquer » (menu contextuel d'un onglet), proposé si `canDuplicate` l'accepte (conversation qui a un fichier). */
  onDuplicate?: (t: OpenTerminal) => void;
  canDuplicate?: (t: OpenTerminal) => boolean;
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

export function TerminalTabBar({ terminals, home = "project", active, onSelect, onClose, onExport, onDuplicate, canDuplicate, onMoveGroup, onMoveTab, isKeptAwake, onToggleKeepAwake, extra }: BarProps) {
  // État de chaque conversation ouverte : pastille dans son onglet.
  const activities = useActivities();
  const asleep = useAsleep();
  // Menu contextuel ouvert sur un onglet.
  const [menu, setMenu] = useState<{ at: MenuPosition; tab: OpenTerminal } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Un léger déplacement avant de glisser : un simple clic sélectionne toujours l'onglet.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  if (terminals.length === 0 && !extra) return null;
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
        onExport || onDuplicate || onToggleKeepAwake
          ? (e) => {
              e.preventDefault();
              setMenu({ at: { x: e.clientX, y: e.clientY }, tab: t });
            }
          : undefined
      }
      title={
        t.group
          ? `${t.title}\n${tr(t.group.kind === "hub" ? "conversation.tabs.groupHub" : "conversation.tabs.groupProject", { name: t.group.name })}\n${t.cwd}`
          : `${t.title}\n${t.cwd}`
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
        title={tr("common.close")}
        onClick={(e) => {
          e.stopPropagation();
          onClose(t);
        }}
      >
        <X size={12} />
      </button>
    </div>
  );
  const grouped = terminals.every((t) => t.group) ? groupTabs(terminals) : null;
  return (
    <div className="terminal-tabs" role="tablist">
      <button
        className={"terminal-tab home" + (active === null ? " active" : "")}
        onClick={() => onSelect(null)}
        title={home === "hub" ? tr("conversation.tabs.backToHub") : home === "chantier" ? tr("chantier.view.backTo") : tr("conversation.tabs.backToProject")}
      >
        {home === "hub" ? <Network size={14} /> : home === "chantier" ? <ClipboardList size={14} /> : <FolderKanban size={14} />}{" "}
        {home === "hub" ? tr("conversation.tabs.hub") : home === "chantier" ? tr("chantier.entry.open") : tr("conversation.tabs.projects")}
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

interface StackProps {
  terminals: OpenTerminal[];
  /** Module Review activé : `/pair-review` dans une conversation (absent : module désactivé). */
  onReview?: (t: OpenTerminal, agent: string | null) => Promise<void>;
  /** Module Review activé : « Gérer les reviewers… » / « Créer un reviewer… » (`create`) du
   *  menu de `/pair-review ` : onglet Review des réglages, sur le projet de la conversation. */
  onManageReviewers?: (t: OpenTerminal, create: boolean) => void;
  /** Ouvre la fenêtre de diff de la review d'un auteur. */
  onOpenReview?: (authorId: string) => void;
  /** Ouvre la conversation reviewer d'une review. */
  onOpenReviewer?: (reviewerId: string, cwd: string) => void;
  /** « Mettre un prompt en attente » (pied de conversation) : ouvre la saisie pour le projet de cette conversation. */
  onAddPrompt?: (sessionId: string) => void;
  /** Bouton « Chantier » de la barre d'outils : ouvre la vue Chantier du projet de cette
   *  conversation (undefined : module inactif, ou projet sans chantier). */
  boardOf?: (sessionId: string) => (() => void) | undefined;
  active: string | null;
  onClose: (t: OpenTerminal) => void;
  /** `claude` a démarré dans le terminal de cette conversation. */
  onStarted?: (t: OpenTerminal) => void;
  /** Résultat de la recherche globale à montrer dans la conversation ouverte concernée. */
  focus?: SearchFocus | null;
  /** « Ignorer » sur une suggestion (bandeau de l'onglet). */
  onDismissSuggestion?: (s: Suggestion) => void;
  /** Gestionnaires des actions des suggestions (voir SuggestionBanners). */
  suggestionActions?: Partial<Record<string, SuggestionActionHandler>>;
  /** Hand off d'une conversation (bouton de la barre d'outils et du bandeau de suggestion). */
  onHandoff?: (sessionId: string) => void;
  /** Module Skills activé : `/kill-and-check-skill` termine une conversation (absent : module désactivé). */
  onCheckSkill?: (t: OpenTerminal) => void;
  /** Parente et suite d'une conversation (liens de hand off). */
  lineageOf?: (sessionId: string) => HandoffLineage;
  /** Ouvre une conversation par son identifiant (onglet, ou archives). */
  onOpenConversation?: (sessionId: string) => void;
  /** Frappe dans une conversation (règle « conversation ancienne »). */
  onTyping?: (sessionId: string, cold: ColdInfo | null) => void;
  /** Délai avant la mise en veille d'un onglet inactif (null : jamais), voir src/sleep.ts. */
  sleepAfterMs?: (sessionId: string) => number | null;
  /** Seuil (jetons) de l'alerte « cache expiré » avant envoi (null : coupée), voir src/cacheWarning.ts. */
  cacheAlertPercent?: (sessionId: string) => number | null;
  /** « Ne plus prévenir pour cette conversation » (alerte « cache expiré »). */
  onMuteCacheAlert?: (sessionId: string) => void;
  /** Demandes de permission en carte dans la conversation (ADR 0008) ; sinon le terminal remonte. */
  permissionCards?: boolean;
}

export function TerminalStack({
  terminals,
  active,
  onClose,
  onStarted,
  focus,
  onDismissSuggestion,
  suggestionActions,
  onHandoff,
  onCheckSkill,
  lineageOf,
  onOpenConversation,
  onTyping,
  onReview,
  onManageReviewers,
  onOpenReview,
  onOpenReviewer,
  onAddPrompt,
  boardOf,
  sleepAfterMs,
  cacheAlertPercent,
  onMuteCacheAlert,
  permissionCards = true,
}: StackProps) {
  return (
    <div className="terminal-stack" style={{ display: active ? undefined : "none" }}>
      {terminals.map((t) => (
        <TerminalView
          key={t.sessionId}
          sessionId={t.sessionId}
          cwd={t.cwd}
          isNew={t.isNew}
          active={active === t.sessionId}
          onClose={() => onClose(t)}
          onStarted={() => onStarted?.(t)}
          focus={focus?.sessionId === t.sessionId ? focus : null}
          onDismissSuggestion={onDismissSuggestion}
          suggestionActions={suggestionActions}
          onHandoff={onHandoff && (() => onHandoff(t.sessionId))}
          onCheckSkill={onCheckSkill && (() => onCheckSkill(t))}
          lineage={lineageOf?.(t.sessionId)}
          onOpenConversation={onOpenConversation}
          onTyping={onTyping && ((cold) => onTyping(t.sessionId, cold))}
          onReview={onReview && ((agent) => onReview(t, agent))}
          onManageReviewers={onManageReviewers && ((create) => onManageReviewers(t, create))}
          onOpenReview={onOpenReview}
          onOpenReviewer={onOpenReviewer}
          onAddPrompt={onAddPrompt ? () => onAddPrompt(t.sessionId) : undefined}
          onBoard={boardOf?.(t.sessionId)}
          sleepAfterMs={sleepAfterMs?.(t.sessionId) ?? null}
          cacheAlertPercent={cacheAlertPercent?.(t.sessionId) ?? null}
          onMuteCacheAlert={onMuteCacheAlert && (() => onMuteCacheAlert(t.sessionId))}
          permissionCards={permissionCards}
        />
      ))}
    </div>
  );
}

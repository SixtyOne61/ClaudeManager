// Barre latérale, en trois onglets : Projets, Conversations (du projet courant) et Hubs (voir
// src/hubs.ts et HubsPanel dans Hubs.tsx). Catégories (réordonnables), projets
// (déplaçables entre catégories), section « Non classés », accès aux archives et aux réglages. Icône 💡 sur une conversation
// qui a une suggestion, et sur son projet et sa catégorie (voir src/suggestions.ts).

import { memo, useCallback, useMemo, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  Archive,
  BookOpen,
  CalendarClock,
  ChartColumn,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Copy,
  FileDown,
  FolderPlus,
  FolderTree,
  MessageCircle,
  GripVertical,
  Lightbulb,
  ListPlus,
  MoreHorizontal,
  MessagesSquare,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  TriangleAlert,
  NotebookPen,
} from "lucide-react";
import type { Category, Config, ProjectInfo, SessionInfo } from "../api";
import { colorStyle, modKey, projectShown } from "../util";
import { projectName, relativeDate } from "../format";
import { pendingPromptsOf } from "../pendingPrompts";
import { expandSection, groupBySection, putConversationInSection, storedSectionId } from "../sections";
import { t } from "../i18n";
import { ColorPicker } from "./ColorPicker";
import { ChangesMenuItem } from "./ChangesMenuItem";
import { ContextMenu, type MenuPosition } from "./ContextMenu";
import { UpdateButton } from "./UpdateButton";
import { UsageLimits } from "./UsageLimits";
import { SignedOutBanner } from "./Account";
import { ActivityCounts, ActivityDot } from "./Activity";
import { countActivities, useActivities, type ActivityCount } from "../activity";
import { hasSuggestion, useSuggestions } from "../suggestions";
import { ConversationSuggestionIcon, SuggestionIcon } from "./Suggestions";
import { HubLinkIcon, HubsPanel, type HubActions } from "./Hubs";
import { AnalysingBadge } from "../modules/skills/SkillProposals";
import { scheduledTasksEnabled } from "../modules/scheduledTasks/settings";
import { UnreadReports } from "../modules/scheduledTasks/UnreadReports";
import { usePopover } from "../usePopover";
import { SectionTree, useSameIds } from "./SectionTree";
import { loadPref, readPref, savePref } from "../prefs";

/** Identifiants des conversations d'une liste de projets (pour les compteurs d'activité). */
const sessionIds = (list: ProjectInfo[]) => list.flatMap((p) => p.sessions.map((s) => s.id));

/** Conteneur « Non classés » (pas une vraie catégorie). */
const NONE = "none";

export type Selection =
  | { kind: "project"; key: string }
  /** Vue Chantier d'un projet (module Chantier). */
  | { kind: "chantier"; key: string }
  | { kind: "hub"; id: string }
  | { kind: "archives" }
  | { kind: "usage" }
  /** Skills trouvés sur disque (cœur de l'app, sans rapport avec le module Skills). */
  | { kind: "skills" }
  /** Module Tâches planifiées. */
  | { kind: "scheduledTasks" }
  | null;

interface Props {
  config: Config;
  projects: Map<string, ProjectInfo>;
  selection: Selection;
  loading: boolean;
  onSelect: (s: Selection) => void;
  onRefresh: () => void;
  onCategoriesChange: (cats: Category[]) => void;
  onAddCategory: () => void;
  onRenameCategory: (cat: Category) => void;
  onDeleteCategory: (cat: Category) => void;
  onAddProject: () => void;
  /** Recherche globale (dans le contenu de toutes les conversations). */
  onSearch?: () => void;
  searchActive?: boolean;
  /** Projet de la conversation affichée (ou, à défaut, du projet sélectionné). */
  currentProject?: ProjectInfo;
  /** Conversation dont l'onglet est affiché. */
  activeSessionId?: string | null;
  /** Ouvre une conversation dans le terminal intégré. */
  onOpenConversation: (s: SessionInfo, project: ProjectInfo) => void;
  /** Modifie la configuration (sections du projet courant). */
  onConfigChange: (change: (c: Config) => Config) => void;
  /** Nouvelle conversation dans le terminal intégré, rangée dans la section (null = section par défaut). */
  onNewConversation: (project: ProjectInfo, sectionId: string | null) => void;
  onSettings?: () => void;
  /** Ouvre la fenêtre « Skills proposés ». */
  onSkills?: () => void;
  /** Projets (clés) qui ont un chantier, module Chantier actif : icône vers la vue Chantier. */
  boardProjects?: ReadonlySet<string>;
  onAddHub: () => void;
  /** Actions sur les hubs (onglet Hubs). */
  hubActions: HubActions;
  /** Conversation déposée sur un hub (glisser un membre d'un hub à l'autre, onglet Hubs). */
  onDropOnHub: (hubId: string, sessionId: string) => void;
  /** « Exporter en Markdown… » (menu contextuel d'une conversation). */
  onExportConversation?: (s: SessionInfo, project: ProjectInfo) => void;
  /** « Dupliquer » (menu contextuel d'une conversation). */
  onDuplicateConversation?: (s: SessionInfo) => void;
  onOpenChanges?: (s: SessionInfo, project: ProjectInfo) => void;
}

/** Vue de la barre latérale : projets, conversations du projet courant, ou hubs. */
type SidebarView = "projects" | "conversations" | "hubs";

// Mémorise les catégories repliées (confort local, sans importance si perdu).
function loadCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(readPref("collapsed") ?? "[]"));
  } catch {
    return new Set();
  }
}
function saveCollapsed(s: Set<string>) {
  savePref("collapsed", JSON.stringify([...s]));
}

/**
 * Mémorisée : `App` lui passe des fonctions stables (src/useStable.ts) et des projets
 * inchangés d'un scan à l'autre (src/scanStore.ts) ; elle ne se redessine que si ce qu'elle
 * affiche a changé. Les lignes (projets, conversations) le sont aussi.
 */
export const Sidebar = memo(SidebarImpl);

function SidebarImpl(props: Props) {
  const { config, projects } = props;
  const [dragId, setDragId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const [view, setViewState] = useState<SidebarView>(() => loadPref("sidebarView", ["projects", "conversations", "hubs"], "projects"));
  const [reduced, setReducedState] = useState(() => loadPref("sidebarReduced", ["0", "1"], "0") === "1");
  const setView = (v: SidebarView) => {
    setViewState(v);
    savePref("sidebarView", v);
  };
  const setReduced = (r: boolean) => {
    setReducedState(r);
    savePref("sidebarReduced", r ? "1" : "0");
  };
  // État des conversations : compteurs « en cours » et « action requise ».
  const activities = useActivities();
  // Suggestions : icône 💡 sur les projets et catégories concernés.
  const suggestions = useSuggestions();
  const sameIds = useSameIds();

  // Un petit déplacement est nécessaire avant de commencer à glisser : les clics restent des clics.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  /** Catégorie contenant un projet (ou NONE). */
  const containerOf = (key: string) => config.categories.find((c) => c.projectKeys.includes(key))?.id ?? NONE;

  /** Projet archivé : il n'apparaît plus que dans les Archives. */
  const isArchived = (p: ProjectInfo) => !!config.projects[p.key]?.archived;

  /** Projets de chaque catégorie, dans l'ordre enregistré (sans les projets archivés). */
  const categoryProjects = (cat: Category) =>
    cat.projectKeys.map((k) => projects.get(k)).filter((p): p is ProjectInfo => !!p && !isArchived(p));

  /** Non classés : par activité la plus récente ; les projets temporaires sont masqués par défaut. */
  const uncategorized = useMemo(() => {
    const assigned = new Set(config.categories.flatMap((c) => c.projectKeys));
    return [...projects.values()]
      .filter((p) => !p.noProject && !assigned.has(p.key) && projectShown(p, config))
      .sort((a, b) => (b.lastActivity ?? "").localeCompare(a.lastActivity ?? ""));
  }, [projects, config]);

  /**
   * Détection de la cible : en glissant un projet, on vise d'abord un autre projet,
   * puis une zone de dépôt ; en glissant une catégorie, uniquement les catégories.
   */
  const collision: CollisionDetection = (args) => {
    const active = String(args.active.id);
    if (active.startsWith("c:")) {
      const cats = args.droppableContainers.filter((c) => String(c.id).startsWith("c:"));
      return closestCenter({ ...args, droppableContainers: cats });
    }
    const hits = pointerWithin(args);
    for (const prefix of ["p:", "zone:", "c:"]) {
      const hit = hits.filter((h) => String(h.id).startsWith(prefix));
      if (hit.length) return hit;
    }
    return [];
  };

  const onDragStart = (e: DragStartEvent) => setDragId(String(e.active.id));

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragId(null);
    if (!over) return;
    const a = String(active.id);
    const o = String(over.id);
    const cats = config.categories.map((c) => ({ ...c, projectKeys: [...c.projectKeys] }));

    // Réordonner les catégories.
    if (a.startsWith("c:")) {
      const from = cats.findIndex((c) => "c:" + c.id === a);
      const to = cats.findIndex((c) => "c:" + c.id === o);
      if (from >= 0 && to >= 0 && from !== to) props.onCategoriesChange(arrayMove(cats, from, to));
      return;
    }

    // Déplacer un projet.
    const key = a.slice(2);
    const source = containerOf(key);
    let target: string;
    let overKey: string | null = null;
    if (o.startsWith("p:")) {
      overKey = o.slice(2);
      target = containerOf(overKey);
    } else if (o.startsWith("zone:")) {
      target = o.slice(5);
    } else if (o.startsWith("c:")) {
      target = o.slice(2);
    } else return;

    if (source === target) {
      // Réordonner dans la même catégorie (« Non classés » est triée automatiquement).
      if (target === NONE || !overKey || overKey === key) return;
      const cat = cats.find((c) => c.id === target)!;
      const from = cat.projectKeys.indexOf(key);
      const to = cat.projectKeys.indexOf(overKey);
      cat.projectKeys = arrayMove(cat.projectKeys, from, to);
    } else {
      // Retirer de la source, insérer dans la cible (à la place du projet survolé, sinon à la fin).
      for (const c of cats) c.projectKeys = c.projectKeys.filter((k) => k !== key);
      const cat = cats.find((c) => c.id === target);
      if (cat) {
        const idx = overKey ? cat.projectKeys.indexOf(overKey) : -1;
        if (idx >= 0) cat.projectKeys.splice(idx, 0, key);
        else cat.projectKeys.push(key);
      }
    }
    props.onCategoriesChange(cats);
  };

  const toggleCollapsed = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      saveCollapsed(next);
      return next;
    });
  };

  const noProject = [...projects.values()].find((p) => p.noProject);
  const draggedProject = dragId?.startsWith("p:") ? projects.get(dragId.slice(2)) : undefined;
  const draggedCategory = dragId?.startsWith("c:") ? config.categories.find((c) => "c:" + c.id === dragId) : undefined;
  const selectedKey = (props.selection?.kind === "project" || props.selection?.kind === "chantier") && !props.searchActive ? props.selection.key : null;


  const row = (p: ProjectInfo, container: string) => (
    <ProjectRow
      key={p.key}
      project={p}
      container={container}
      name={projectName(p, config)}
      color={config.projects[p.key]?.color}
      selected={selectedKey === p.key}
      activity={countActivities(activities, sessionIds([p]))}
      suggested={hasSuggestion(suggestions, sessionIds([p]))}
      pending={pendingPromptsOf(config, p.key).length}
      board={props.boardProjects?.has(p.key) ?? false}
      onSelect={props.onSelect}
    />
  );

  return (
    <aside className={"sidebar" + (reduced ? " reduced" : "")}>
      {reduced ? (
        <div className="sidebar-rail">
          <button className="icon-btn" title={t("sidebar.rail.expand")} onClick={() => setReduced(false)}>
            <PanelLeftOpen size={17} />
          </button>
          <button
            className={"icon-btn" + (view === "projects" ? " on" : "")}
            title={t("sidebar.view.projects")}
            onClick={() => {
              setView("projects");
              setReduced(false);
            }}
          >
            <FolderTree size={17} />
          </button>
          <button
            className={"icon-btn" + (view === "conversations" ? " on" : "")}
            title={t("sidebar.view.conversationsHint")}
            onClick={() => {
              setView("conversations");
              setReduced(false);
            }}
          >
            <MessagesSquare size={17} />
          </button>
          <button
            className={"icon-btn" + (view === "hubs" ? " on" : "")}
            title={t("sidebar.view.hubs")}
            onClick={() => {
              setView("hubs");
              setReduced(false);
            }}
          >
            <Network size={17} />
          </button>
        </div>
      ) : (
        <>
          <div className="sidebar-header">
            <h1>Claude Manager</h1>
            <span className="sidebar-header-actions">
              <button className="icon-btn" title={t("sidebar.header.addProject")} onClick={props.onAddProject}>
                <FolderPlus size={16} />
              </button>
              <button className="icon-btn" title={t("sidebar.header.refresh")} onClick={props.onRefresh} disabled={props.loading}>
                <RefreshCw size={16} className={props.loading ? "spin" : ""} />
              </button>
              <MoreMenu>
                <button
                  className={"nav-item" + (props.selection?.kind === "archives" && !props.searchActive ? " selected" : "")}
                  onClick={() => props.onSelect({ kind: "archives" })}
                >
                  <Archive size={15} /> {t("sidebar.header.archives")} <span className="count">{config.archives.length}</span>
                </button>
                <button
                  className={"nav-item" + (props.selection?.kind === "skills" && !props.searchActive ? " selected" : "")}
                  onClick={() => props.onSelect({ kind: "skills" })}
                  title={t("sidebar.header.skillsHint")}
                >
                  <BookOpen size={15} /> {t("sidebar.header.skills")}
                </button>
                {props.onSkills && (
                  <button className="nav-item" onClick={props.onSkills}>
                    <Lightbulb size={15} /> {t("skills.menu")}
                  </button>
                )}
                {props.onSettings && (
                  <button className="nav-item" onClick={props.onSettings}>
                    <Settings size={15} /> {t("sidebar.header.settings")}
                  </button>
                )}
              </MoreMenu>
              <button className="icon-btn" title={t("sidebar.header.collapse")} onClick={() => setReduced(true)}>
                <PanelLeftClose size={16} />
              </button>
            </span>
          </div>
          <div className="sidebar-views" role="tablist">
            <button role="tab" aria-selected={view === "projects"} className={"sidebar-view" + (view === "projects" ? " active" : "")} onClick={() => setView("projects")}>
              <FolderTree size={14} /> {t("sidebar.view.projects")}
            </button>
            <button
              role="tab"
              aria-selected={view === "conversations"}
              className={"sidebar-view" + (view === "conversations" ? " active" : "")}
              onClick={() => setView("conversations")}
              title={t("sidebar.view.conversationsHint")}
            >
              <MessagesSquare size={14} /> {t("sidebar.view.conversations")}
            </button>
            <button
              role="tab"
              aria-selected={view === "hubs"}
              className={"sidebar-view" + (view === "hubs" ? " active" : "")}
              onClick={() => setView("hubs")}
              title={t("sidebar.view.hubsHint")}
            >
              <Network size={14} /> {t("sidebar.view.hubs")}
            </button>
          </div>
        </>
      )}
      {!reduced && view === "conversations" && (
        <ConversationsPanel
          config={config}
          project={props.currentProject}
          activeSessionId={props.activeSessionId ?? null}
          activities={activities}
          onOpen={props.onOpenConversation}
          onConfigChange={props.onConfigChange}
          onNew={props.onNewConversation}
          onExport={props.onExportConversation}
          onDuplicate={props.onDuplicateConversation}
          onChanges={props.onOpenChanges}
        />
      )}
      {!reduced && view === "hubs" && (
        <HubsPanel
          config={config}
          projects={projects}
          activities={activities}
          activeSessionId={props.activeSessionId ?? null}
          selectedHubId={props.selection?.kind === "hub" && !props.searchActive ? props.selection.id : null}
          collapsed={collapsed}
          onToggle={toggleCollapsed}
          actions={props.hubActions}
          onAddHub={props.onAddHub}
          onDropOnHub={props.onDropOnHub}
        />
      )}
      {!reduced && view === "projects" && (
        <>
      {noProject && (
        <NoProjectRow
          project={noProject}
          name={projectName(noProject, config)}
          color={config.projects[noProject.key]?.color}
          selected={selectedKey === noProject.key}
          activity={countActivities(activities, sessionIds([noProject]))}
          suggested={hasSuggestion(suggestions, sessionIds([noProject]))}
          pending={pendingPromptsOf(config, noProject.key).length}
          onSelect={() => props.onSelect({ kind: "project", key: noProject.key })}
          onNew={() => props.onNewConversation(noProject, null)}
        />
      )}
      <div className="sidebar-toolbar">
        <button className="btn small" onClick={props.onAddCategory}>
          <Plus size={14} /> {t("sidebar.projects.addCategory")}
        </button>
      </div>

      <div className="sidebar-scroll">
        <DndContext sensors={sensors} collisionDetection={collision} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}>
          <SortableContext items={sameIds("categories", config.categories.map((c) => "c:" + c.id))} strategy={verticalListSortingStrategy}>
            {config.categories.map((cat) => {
              const list = categoryProjects(cat);
              return (
                <CategoryBlock
                  key={cat.id}
                  category={cat}
                  count={list.length}
                  activity={countActivities(activities, sessionIds(list))}
                  suggested={hasSuggestion(suggestions, sessionIds(list))}
                  collapsed={collapsed.has(cat.id)}
                  onToggle={() => toggleCollapsed(cat.id)}
                  onRename={() => props.onRenameCategory(cat)}
                  onDelete={() => props.onDeleteCategory(cat)}
                  onColor={(color) =>
                    props.onCategoriesChange(config.categories.map((c) => (c.id === cat.id ? { ...c, color } : c)))
                  }
                >
                  <SortableContext items={sameIds("c:" + cat.id, list.map((p) => "p:" + p.key))} strategy={verticalListSortingStrategy}>
                    {list.map((p) => row(p, cat.id))}
                  </SortableContext>
                </CategoryBlock>
              );
            })}
          </SortableContext>

          <Zone id={NONE} className="category uncategorized">
            <div className="category-header static">
              <span className="category-name">{t("sidebar.projects.uncategorized")}</span>
              {hasSuggestion(suggestions, sessionIds(uncategorized)) && <SuggestionIcon title={t("sidebar.groupSuggestionHint")} />}
              <ActivityCounts {...countActivities(activities, sessionIds(uncategorized))} />
              <span className="count">{uncategorized.length}</span>
            </div>
            <SortableContext items={sameIds(NONE, uncategorized.map((p) => "p:" + p.key))} strategy={verticalListSortingStrategy}>
              {uncategorized.map((p) => row(p, NONE))}
            </SortableContext>
            {uncategorized.length === 0 && <div className="empty-zone">{t("sidebar.projects.noProjects")}</div>}
          </Zone>

          <DragOverlay dropAnimation={null}>
            {draggedProject && (
              <div className="project-row overlay" style={colorStyle(config.projects[draggedProject.key]?.color)}>
                {projectName(draggedProject, config)}
              </div>
            )}
            {draggedCategory && (
              <div className="category overlay" style={colorStyle(draggedCategory.color)}>
                <div className="category-header">{draggedCategory.name}</div>
              </div>
            )}
          </DragOverlay>
        </DndContext>
      </div>

        </>
      )}

      {!reduced && (
      <div className="sidebar-footer">
        {props.onSearch && (
          <button
            className={"nav-item" + (props.searchActive ? " selected" : "")}
            onClick={props.onSearch}
            title={t("sidebar.footer.searchAllHint", { mod: modKey })}
          >
            <Search size={15} /> {t("sidebar.footer.searchAll")}
          </button>
        )}
        <SignedOutBanner />
        <UsageLimits />
        <button
          className={"nav-item small" + (props.selection?.kind === "usage" && !props.searchActive ? " selected" : "")}
          onClick={() => props.onSelect({ kind: "usage" })}
          title={t("sidebar.footer.usageHint")}
        >
          <ChartColumn size={14} /> {t("sidebar.footer.usage")}
        </button>
        {scheduledTasksEnabled(config) && (
          <button
            className={"nav-item small" + (props.selection?.kind === "scheduledTasks" && !props.searchActive ? " selected" : "")}
            onClick={() => props.onSelect({ kind: "scheduledTasks" })}
            title={t("scheduledTasks.view.hint")}
          >
            <CalendarClock size={14} /> {t("scheduledTasks.view.title")} <UnreadReports />
          </button>
        )}
        <UpdateButton />
      </div>
      )}
    </aside>
  );
}

/** Menu « … » de l'en-tête : options rarement utilisées. */
function MoreMenu({ children }: { children: React.ReactNode }) {
  const { open, setOpen, ref } = usePopover();
  return (
    <div className="color-picker" ref={ref}>
      <button className="icon-btn" title={t("sidebar.header.more")} onClick={() => setOpen((o) => !o)}>
        <MoreHorizontal size={16} />
      </button>
      {open && (
        <div className="popover menu more-menu" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

/** Conversations du projet courant, rangées par section (la plus récente d'abord). */
function ConversationsPanel(props: {
  config: Config;
  project?: ProjectInfo;
  activeSessionId: string | null;
  activities: ReadonlyMap<string, import("../activity").Activity>;
  onOpen: (s: SessionInfo, project: ProjectInfo) => void;
  /** Nouvelle conversation dans le terminal intégré, rangée dans la section (null = section par défaut). */
  onNew: (project: ProjectInfo, sectionId: string | null) => void;
  onConfigChange: (change: (c: Config) => Config) => void;
  onExport?: (s: SessionInfo, project: ProjectInfo) => void;
  onDuplicate?: (s: SessionInfo) => void;
  onChanges?: (s: SessionInfo, project: ProjectInfo) => void;
}) {
  const { project, config } = props;
  const [addingSection, setAddingSection] = useState(false);
  // Même fonction pour toutes les lignes, d'un rendu à l'autre (lignes mémorisées).
  const projectRef = useRef(project);
  projectRef.current = project;
  const { onOpen } = props;
  const openRow = useCallback((s: SessionInfo) => projectRef.current && onOpen(s, projectRef.current), [onOpen]);
  const { onExport } = props;
  const exportRow = useCallback((s: SessionInfo) => projectRef.current && onExport?.(s, projectRef.current), [onExport]);
  const { onChanges } = props;
  const changesRow = useCallback((s: SessionInfo) => projectRef.current && onChanges?.(s, projectRef.current), [onChanges]);
  if (!project) return <div className="sidebar-scroll"><div className="empty-zone">{t("sidebar.conversations.noProject")}</div></div>;
  const list = [...project.sessions].sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
  const groups = groupBySection(config, project.key, list);
  const change = props.onConfigChange;

  const convRow = (s: SessionInfo) => (
    <ConversationRow
      key={s.id}
      session={s}
      config={config}
      color={config.conversations[s.id]?.color}
      selected={props.activeSessionId === s.id}
      activity={props.activities.get(s.id)}
      onOpen={openRow}
      onExport={props.onExport ? exportRow : undefined}
      onDuplicate={props.onDuplicate}
      onChanges={props.onChanges ? changesRow : undefined}
      projectPath={project.path}
    />
  );

  const projectColor = config.projects[project.key]?.color;
  return (
    <>
      <div className="sidebar-project-title" style={colorStyle(projectColor)} title={project.path ?? project.key}>
        <span className="project-name">{projectName(project, config)}</span>
        <PendingCount count={pendingPromptsOf(config, project.key).length} />
        <span className="count">{list.length}</span>
      </div>
      <div className="sidebar-toolbar">
        <button className="btn small" onClick={() => setAddingSection(true)} title={t("sidebar.section.addHint")}>
          <ListPlus size={14} /> {t("sidebar.section.add")}
        </button>
      </div>
      <div className="sidebar-scroll">
        {list.length === 0 && <div className="empty-zone">{t("sidebar.conversations.empty")}</div>}
        {/* Largeur minimale selon la profondeur : au-delà de la barre, défilement horizontal plutôt que des noms écrasés. */}
        <div style={{ minWidth: 220 + Math.max(0, ...groups.sections.map((g) => g.depth)) * 12 }}>
          <SectionTree
            variant="sidebar"
            config={config}
            projectKey={project.key}
            groups={groups}
            onConfigChange={change}
            renderSession={convRow}
            renderSessionOverlay={(s) => (
              <div className="project-row overlay" style={colorStyle(config.conversations[s.id]?.color)}>
                {s.title}
              </div>
            )}
            // Section repliée (ou dans une section repliée) : dépliée pour voir la conversation arriver.
            onMoveConversations={(target, ids) =>
              change((c) => expandSection(ids.reduce((cfg, id) => putConversationInSection(cfg, project.key, storedSectionId(target), id), c), project.key, target))
            }
            onNew={project.path ? (sectionId) => props.onNew(project, sectionId) : undefined}
            addingSection={addingSection}
            onAddingSectionChange={setAddingSection}
          />
        </div>
      </div>
    </>
  );
}

/** Conversation de la liste (glissable vers une section) ; redessinée seulement si elle change. */
const ConversationRow = memo(function ConversationRow(props: {
  session: SessionInfo;
  config: Config;
  color?: string | null;
  selected: boolean;
  activity?: import("../activity").Activity;
  onOpen: (s: SessionInfo) => void;
  /** Menu contextuel « Exporter en Markdown… », « Dupliquer » et « Changements » (aucun des trois : pas de menu). */
  onExport?: (s: SessionInfo) => void;
  onDuplicate?: (s: SessionInfo) => void;
  onChanges?: (s: SessionInfo) => void;
  projectPath?: string | null;
}) {
  const { session: s, onExport, onDuplicate, onChanges } = props;
  const drag = useDraggable({ id: "v:" + s.id });
  const [menu, setMenu] = useState<MenuPosition | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  // Une conversation provisoire n'a pas encore de fichier : rien à exporter ni à dupliquer.
  const onContextMenu = (onExport || onDuplicate || onChanges) && !s.provisional
    ? (e: React.MouseEvent) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }
    : undefined;
  return (
    <div
      ref={drag.setNodeRef}
      className={"project-row conv-row" + (props.selected ? " selected" : "") + (props.color ? " colored" : "")}
      style={{ ...colorStyle(props.color), opacity: drag.isDragging ? 0.35 : 1 }}
      title={s.firstPrompt ?? s.title}
      onClick={() => props.onOpen(s)}
      onContextMenu={onContextMenu}
      {...drag.attributes}
      {...drag.listeners}
    >
      <ActivityDot activity={props.activity} />
      <span className="project-name">{s.title}</span>
      {menu && (
        <ContextMenu at={menu} onClose={closeMenu}>
          {onDuplicate && (
            <button className="menu-item" role="menuitem" onClick={() => onDuplicate(s)}>
              <Copy size={13} /> {t("conversation.duplicate.menu")}
            </button>
          )}
          {onExport && (
            <button className="menu-item" role="menuitem" onClick={() => onExport(s)}>
              <FileDown size={13} /> {t("conversation.export.menu")}
            </button>
          )}
          {onChanges && <ChangesMenuItem cwd={s.cwd ?? props.projectPath} onOpen={() => onChanges(s)} />}
        </ContextMenu>
      )}
      <AnalysingBadge sessionId={s.id} />
      <HubLinkIcon config={props.config} sessionId={s.id} />
      <ConversationSuggestionIcon sessionId={s.id} />
      <span className="project-meta">{s.provisional ? t("sidebar.conversations.new") : relativeDate(s.updatedAt)}</span>
    </div>
  );
});

/** Zone de dépôt (liste de projets d'une catégorie). */
function Zone({ id, className, children }: { id: string; className: string; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: "zone:" + id });
  return (
    <section ref={setNodeRef} className={className + (isOver ? " drop-over" : "")}>
      {children}
    </section>
  );
}

function CategoryBlock(props: {
  category: Category;
  count: number;
  /** Conversations en cours / en attente de réponse dans la catégorie. */
  activity: ActivityCount;
  /** Une conversation de la catégorie a une suggestion. */
  suggested: boolean;
  collapsed: boolean;
  onToggle: () => void;
  onRename: () => void;
  onDelete: () => void;
  onColor: (c: string | null) => void;
  children: React.ReactNode;
}) {
  const { category: cat } = props;
  const sortable = useSortable({ id: "c:" + cat.id });
  const zone = useDroppable({ id: "zone:" + cat.id });
  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition,
    opacity: sortable.isDragging ? 0.4 : 1,
    ...colorStyle(cat.color),
  };
  // Les boutons ne doivent pas déclencher le glisser-déposer.
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  return (
    <section ref={sortable.setNodeRef} style={style} className={"category" + (cat.color ? " colored" : "") + (zone.isOver ? " drop-over" : "")}>
      <div className="category-header" {...sortable.attributes} {...sortable.listeners}>
        <GripVertical size={14} className="grip" />
        <button className="icon-btn bare" onPointerDown={stop} onClick={props.onToggle} title={props.collapsed ? t("common.expand") : t("common.collapse")}>
          {props.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <span className="category-name" onDoubleClick={props.onRename}>
          {cat.name}
        </span>
        {props.suggested && <SuggestionIcon title={t("sidebar.groupSuggestionHint")} />}
        <ActivityCounts {...props.activity} />
        <span className="count">{props.count}</span>
        <span className="hover-actions" onPointerDown={stop}>
          <button className="icon-btn" title={t("common.rename")} onClick={props.onRename}>
            <Pencil size={13} />
          </button>
          <ColorPicker compact value={cat.color} onChange={props.onColor} title={t("sidebar.category.color")} />
          <button className="icon-btn" title={t("sidebar.category.delete")} onClick={props.onDelete}>
            <Trash2 size={13} />
          </button>
        </span>
      </div>
      <div ref={zone.setNodeRef} className="category-body">
        {!props.collapsed && props.children}
        {!props.collapsed && props.count === 0 && <div className="empty-zone">{t("sidebar.category.dropProjects")}</div>}
      </div>
    </section>
  );
}

/** Ligne d'un projet ; redessinée seulement si ce qu'elle affiche change (compteurs comparés par valeur). */
const ProjectRow = memo(function ProjectRow(props: {
  project: ProjectInfo;
  container: string;
  name: string;
  color?: string | null;
  selected: boolean;
  /** Conversations en cours / en attente de réponse dans le projet. */
  activity: ActivityCount;
  /** Une conversation du projet a une suggestion. */
  suggested: boolean;
  /** Nombre de futurs prompts (liste « À lancer »). */
  pending: number;
  /** Le projet a un chantier (module actif) : icône qui ouvre la vue Chantier. */
  board: boolean;
  onSelect: (s: Selection) => void;
}) {
  const { project: p } = props;
  const s = useSortable({ id: "p:" + p.key, data: { container: props.container } });
  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(s.transform),
    transition: s.transition,
    opacity: s.isDragging ? 0.35 : 1,
    ...colorStyle(props.color),
  };
  return (
    <div
      ref={s.setNodeRef}
      style={style}
      className={"project-row" + (props.selected ? " selected" : "") + (props.color ? " colored" : "")}
      onClick={() => props.onSelect({ kind: "project", key: p.key })}
      title={p.path ?? p.key}
      {...s.attributes}
      {...s.listeners}
    >
      <span className="project-name">{props.name}</span>
      {!p.exists && <TriangleAlert size={13} className="warn" aria-label={t("sidebar.project.folderMissing")} />}
      {props.suggested && <SuggestionIcon title={t("sidebar.groupSuggestionHint")} />}
      <ActivityCounts {...props.activity} />
      <PendingCount count={props.pending} />
      {props.board && (
        <button
          className="icon-btn bare chantier-entry"
          title={t("chantier.entry.openHint")}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            props.onSelect({ kind: "chantier", key: p.key });
          }}
        >
          <ClipboardList size={13} />
        </button>
      )}
      <span className="project-meta">
        {p.sessions.length > 0 ? `${p.sessions.length} · ${relativeDate(p.lastActivity)}` : t("sidebar.project.empty")}
      </span>
    </div>
  );
}, (a, b) => {
  const keys = Object.keys(a) as (keyof typeof a)[];
  return (
    keys.length === Object.keys(b).length &&
    keys.every((k) => (k === "activity" ? a.activity.running === b.activity.running && a.activity.action === b.activity.action : a[k] === b[k]))
  );
});

/** Entrée fixe « Hors projet », au-dessus des catégories : ni déplacée, ni archivée. */
function NoProjectRow(props: {
  project: ProjectInfo;
  name: string;
  color?: string | null;
  selected: boolean;
  activity: ActivityCount;
  suggested: boolean;
  pending: number;
  onSelect: () => void;
  onNew: () => void;
}) {
  const { sessions, lastActivity } = props.project;
  return (
    <div
      className={"project-row no-project-row" + (props.selected ? " selected" : "") + (props.color ? " colored" : "")}
      style={colorStyle(props.color)}
      onClick={props.onSelect}
      title={t("sidebar.noProject.hint")}
    >
      <MessageCircle size={14} />
      <span className="project-name">{props.name}</span>
      {props.suggested && <SuggestionIcon title={t("sidebar.groupSuggestionHint")} />}
      <ActivityCounts {...props.activity} />
      <PendingCount count={props.pending} />
      <span className="project-meta">{sessions.length > 0 ? `${sessions.length} · ${relativeDate(lastActivity)}` : t("sidebar.project.empty")}</span>
      <button
        className="icon-btn"
        title={t("sidebar.noProject.new")}
        onClick={(e) => {
          e.stopPropagation();
          props.onNew();
        }}
      >
        <Plus size={14} />
      </button>
    </div>
  );
}

/** Compteur de futurs prompts à côté d'un projet (absent à zéro). */
function PendingCount({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <span className="pending-count" title={t("pendingPrompts.countHint", { count })}>
      <NotebookPen size={11} /> {count}
    </span>
  );
}

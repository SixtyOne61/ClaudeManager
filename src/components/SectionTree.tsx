// Arbre des sections d'un projet, commun à la vue du projet et à la barre latérale :
// glisser-déposer (sections réordonnées ou imbriquées, conversations rangées), en-têtes de
// section avec leurs actions, et boîtes de dialogue « nouvelle section » / « renommer ».
// Le rendu des conversations et la sélection restent à l'appelant.

import { useEffect, useRef, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { ask } from "@tauri-apps/plugin-dialog";
import { ChevronDown, ChevronRight, GitBranchPlus, GripVertical, ListPlus, Pencil, Plus, Trash2 } from "lucide-react";
import type { Config, Section, SessionInfo } from "../api";
import { colorStyle } from "../util";
import {
  DEFAULT_SECTION_ID,
  addSection,
  canNestSection,
  deleteSection,
  expandSection,
  fallbackSection,
  groupBySection,
  isAncestorSection,
  moveSection,
  nestSection,
  renameSection,
  sectionName,
  setSectionCollapsed,
  setSectionColor,
  storedSectionId,
  type SectionNode,
} from "../sections";
import { t } from "../i18n";
import { useDragExpand } from "../useDragExpand";
import { ColorPicker } from "./ColorPicker";
import { TextPrompt } from "./Dialogs";

/**
 * Même tableau d'identifiants qu'au rendu précédent (par clé) tant que son contenu ne change
 * pas : `SortableContext` recrée son contexte à chaque nouveau tableau, ce qui redessinerait
 * toutes les lignes triables même mémorisées.
 */
export function useSameIds() {
  const cache = useRef(new Map<string, string[]>());
  return (key: string, ids: string[]): string[] => {
    const prev = cache.current.get(key);
    if (prev && prev.length === ids.length && prev.every((x, i) => x === ids[i])) return prev;
    cache.current.set(key, ids);
    return ids;
  };
}

type SelectState = "none" | "some" | "all";

/** Case « tout sélectionner » des en-têtes de section (vue du projet). */
export interface SectionSelection {
  /** Une sélection existe : les cases restent visibles. */
  selecting: boolean;
  state: (list: SessionInfo[]) => SelectState;
  toggle: (list: SessionInfo[]) => void;
}

/** Conversations d'une section et de toutes ses sous-sections. */
const subtreeSessions = (node: SectionNode): SessionInfo[] => [...node.sessions, ...node.children.flatMap(subtreeSessions)];

export function SectionTree(props: {
  /** `sidebar` : classes `category*` de la barre latérale ; `main` : classes `section*` de la vue du projet. */
  variant: "main" | "sidebar";
  config: Config;
  projectKey: string;
  groups: ReturnType<typeof groupBySection>;
  onConfigChange: (change: (c: Config) => Config) => void;
  /** Ligne d'une conversation (glissable avec l'id `v:<id>`) ; `dragged` : conversation en cours de glisser. */
  renderSession: (s: SessionInfo, dragged: SessionInfo | undefined) => React.ReactNode;
  /** Aperçu de la conversation glissée. */
  renderSessionOverlay: (s: SessionInfo) => React.ReactNode;
  /** Conversations emmenées en glissant `id` (par défaut, elle seule). */
  draggedIds?: (id: string) => string[];
  /** Range des conversations dans une section (déjà filtrées : aucune n'y est encore). */
  onMoveConversations: (sectionId: string, ids: string[]) => void;
  /** Nouvelle conversation dans une section (`null` = section par défaut) ; absent si impossible. */
  onNew?: (sectionId: string | null) => void;
  /** Idem dans un nouveau worktree ; absent si impossible. */
  onNewWorktree?: (sectionId: string | null) => void;
  selection?: SectionSelection;
  /** Masque les sections sans conversation (recherche en cours, projet vide). */
  hideEmpty?: boolean;
  /** Boîte « Nouvelle section » de premier niveau ouverte (bouton de l'appelant). */
  addingSection: boolean;
  onAddingSectionChange: (open: boolean) => void;
}) {
  const { config, projectKey: key, groups, selection } = props;
  const change = props.onConfigChange;
  /** `parentId` : section qui reçoit la nouvelle section (null = premier niveau). */
  const [dialog, setDialog] = useState<{ kind: "new"; parentId: string | null } | { kind: "rename"; section: Section } | null>(null);
  const shownDialog = dialog ?? (props.addingSection ? { kind: "new" as const, parentId: null } : null);
  const closeDialog = () => {
    setDialog(null);
    props.onAddingSectionChange(false);
  };
  const [dragId, setDragId] = useState<string | null>(null);
  // Un petit déplacement est nécessaire avant de commencer à glisser : les clics restent des clics.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const sameIds = useSameIds();
  const sectionOf = (id: string) => groups.sections.find((g) => g.sessions.some((s) => s.id === id))?.section.id ?? DEFAULT_SECTION_ID;

  const draggedSession = dragId?.startsWith("v:") ? groups.sections.flatMap((g) => g.sessions).find((s) => s.id === dragId.slice(2)) : undefined;
  const draggedSection = dragId?.startsWith("s:") ? groups.sections.find((g) => g.section.id === dragId.slice(2))?.section : undefined;
  // Sections repliées dépliées le temps du survol d'un glisser-déposer.
  const dragOpen = useDragExpand(dragId !== null, groups.sections.map((g) => g.section), draggedSection?.id ?? null);

  /**
   * Détection de la cible : une section glissée vise les sections du même niveau ; une
   * conversation glissée vise une zone de dépôt (corps d'une section), sinon un en-tête. Les
   * sections étant imbriquées, la plus petite zone sous le pointeur (la plus profonde) gagne.
   */
  const collision: CollisionDetection = (args) => {
    const area = (id: string | number) => {
      const r = args.droppableRects.get(id);
      return r ? r.width * r.height : Infinity;
    };
    const hits = pointerWithin(args);
    if (String(args.active.id).startsWith("s:")) {
      // Sur le corps d'une autre section : on s'y imbrique (la plus profonde gagne). Ailleurs : réordonnancement.
      const activeId = String(args.active.id).slice(2);
      const all = groups.sections.map((g) => g.section);
      const nest = hits.filter((h) => String(h.id).startsWith("zone:") && canNestSection(all, activeId, String(h.id).slice(5)));
      if (nest.length) return nest.sort((a, b) => area(a.id) - area(b.id));
      // Sur l'en-tête d'une de ses ancêtres (pas sur son corps) : la section en sort.
      const header = hits.find((h) => {
        const id = String(h.id).slice(2);
        return String(h.id).startsWith("s:") && isAncestorSection(all, id, activeId) && !hits.some((z) => z.id === "zone:" + id);
      });
      if (header) return [header];
      const parentOf = (id: string | number) => groups.sections.find((g) => "s:" + g.section.id === String(id))?.parentId ?? null;
      const level = parentOf(args.active.id);
      const secs = args.droppableContainers.filter((c) => String(c.id).startsWith("s:") && parentOf(c.id) === level);
      return closestCenter({ ...args, droppableContainers: secs });
    }
    for (const prefix of ["zone:", "s:"]) {
      const hit = hits.filter((h) => String(h.id).startsWith(prefix));
      if (hit.length) return hit.sort((a, b) => area(a.id) - area(b.id));
    }
    return [];
  };

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragId(null);
    if (!over) return;
    const a = String(active.id);
    const o = String(over.id);
    if (a.startsWith("s:")) {
      if (o.startsWith("s:")) change((c) => moveSection(c, key, a.slice(2), o.slice(2)));
      else if (o.startsWith("zone:")) change((c) => nestSection(c, key, a.slice(2), o.slice(5)));
      return;
    }
    const target = o.startsWith("zone:") ? o.slice(5) : o.startsWith("s:") ? o.slice(2) : null;
    if (!target || !a.startsWith("v:")) return;
    const ids = (props.draggedIds ?? ((id: string) => [id]))(a.slice(2)).filter((id) => sectionOf(id) !== target);
    if (ids.length > 0) props.onMoveConversations(target, ids);
  };

  const confirmDelete = async (node: SectionNode) => {
    const { section } = node;
    const n = section.conversationIds.length;
    const name = sectionName(section);
    const target = sectionName(fallbackSection(config, key, section.id));
    const message =
      node.children.length > 0
        ? t("sidebar.section.deleteConfirmNested", { name, target })
        : n
          ? t("sidebar.section.deleteConfirmMove", { name, defaultName: target })
          : t("sidebar.section.deleteConfirm", { name });
    const ok = await ask(message, {
      title: t("sidebar.section.deleteTitle"),
      kind: "warning",
      okLabel: t("common.delete"),
      cancelLabel: t("common.cancel"),
    });
    if (ok) change((c) => deleteSection(c, key, section.id));
  };

  /** Une action « nouvelle conversation » sur une section, qui la déplie d'abord. */
  const newIn = (run: ((sectionId: string | null) => void) | undefined, sectionId: string) =>
    run &&
    (() => {
      change((c) => expandSection(c, key, sectionId));
      run(storedSectionId(sectionId));
    });

  /** Une section, ses conversations puis ses sous-sections (récursif, profondeur illimitée). */
  const renderSection = (node: SectionNode): React.ReactNode => {
    const { section } = node;
    if (props.hideEmpty && node.total === 0) return null;
    const all = subtreeSessions(node);
    return (
      <SectionBlock
        key={section.id}
        variant={props.variant}
        section={dragOpen.has(section.id) ? { ...section, collapsed: false } : section}
        count={node.total}
        empty={node.sessions.length === 0 && node.children.length === 0}
        selectState={selection?.state(all) ?? "none"}
        selecting={selection?.selecting ?? false}
        onSelectAll={selection && all.some((s) => !s.provisional) ? () => selection.toggle(all) : undefined}
        onToggle={() => change((c) => setSectionCollapsed(c, key, section.id, !section.collapsed))}
        onRename={() => setDialog({ kind: "rename", section })}
        onDelete={section.id === DEFAULT_SECTION_ID ? undefined : () => confirmDelete(node)}
        onColor={(color) => change((c) => setSectionColor(c, key, section.id, color))}
        onAddSub={() => setDialog({ kind: "new", parentId: section.id })}
        onNew={newIn(props.onNew, section.id)}
        onNewWorktree={newIn(props.onNewWorktree, section.id)}
      >
        {node.sessions.map((s) => props.renderSession(s, draggedSession))}
        {node.children.length > 0 && (
          <SortableContext items={sameIds("s:" + section.id, node.children.map((n) => "s:" + n.section.id))} strategy={verticalListSortingStrategy}>
            {node.children.map(renderSection)}
          </SortableContext>
        )}
      </SectionBlock>
    );
  };

  const cls = props.variant === "sidebar" ? "category" : "section";
  return (
    <>
      <DndContext
        sensors={sensors}
        collisionDetection={collision}
        onDragStart={(e) => setDragId(String(e.active.id))}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragId(null)}
      >
        <SortableContext items={sameIds("roots", groups.roots.map((n) => "s:" + n.section.id))} strategy={verticalListSortingStrategy}>
          {groups.roots.map(renderSection)}
        </SortableContext>
        <DragOverlay dropAnimation={null}>
          {draggedSession && props.renderSessionOverlay(draggedSession)}
          {draggedSection && (
            <div className={cls + " overlay"} style={colorStyle(draggedSection.color)}>
              <div className={cls + "-header"}>{sectionName(draggedSection)}</div>
            </div>
          )}
        </DragOverlay>
      </DndContext>
      {shownDialog?.kind === "new" && (
        <TextPrompt
          title={shownDialog.parentId ? t("sidebar.section.newSubTitle") : t("sidebar.section.newTitle")}
          label={t("common.name")}
          onClose={closeDialog}
          onSubmit={(name) => {
            change((c) => addSection(c, key, name, shownDialog.parentId));
            closeDialog();
          }}
        />
      )}
      {shownDialog?.kind === "rename" && (
        <TextPrompt
          title={t("sidebar.section.renameTitle")}
          label={t("common.name")}
          initial={sectionName(shownDialog.section)}
          onClose={closeDialog}
          onSubmit={(name) => {
            change((c) => renameSection(c, key, shownDialog.section.id, name));
            closeDialog();
          }}
        />
      )}
    </>
  );
}

/** Section réordonnable, qui reçoit des conversations. */
function SectionBlock(props: {
  variant: "main" | "sidebar";
  section: Section;
  /** Conversations de la section et de ses sous-sections. */
  count: number;
  /** Ni conversation ni sous-section : affiche l'invitation à déposer. */
  empty: boolean;
  /** Conversations de la section (sous-sections comprises) dans la sélection : aucune, une partie, toutes. */
  selectState: SelectState;
  /** Une sélection existe : la case reste visible. */
  selecting: boolean;
  /** Coche ou décoche toutes les conversations de la section (absent : pas de case). */
  onSelectAll?: () => void;
  onToggle: () => void;
  onRename: () => void;
  /** Absent pour la section par défaut, qui ne se supprime pas. */
  onDelete?: () => void;
  onColor: (c: string | null) => void;
  /** Nouvelle sous-section. */
  onAddSub: () => void;
  onNew?: () => void;
  onNewWorktree?: () => void;
  children: React.ReactNode;
}) {
  const { section } = props;
  const sortable = useSortable({ id: "s:" + section.id });
  const zone = useDroppable({ id: "zone:" + section.id });
  const sidebar = props.variant === "sidebar";
  const cls = sidebar ? "category" : "section";
  // La barre latérale colore toute la section, la vue du projet seulement son en-tête.
  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(sortable.transform),
    transition: sortable.transition,
    opacity: sortable.isDragging ? 0.4 : 1,
    ...(sidebar ? colorStyle(section.color) : {}),
  };
  // Les boutons ne doivent pas déclencher le glisser-déposer.
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  return (
    <section
      ref={sortable.setNodeRef}
      data-section-id={section.id}
      style={style}
      className={cls + (section.color ? " colored" : "") + (zone.isOver || sortable.isOver ? " drop-over" : "")}
    >
      <div
        className={cls + "-header" + (props.selecting || props.selectState !== "none" ? " selecting" : "")}
        style={sidebar ? undefined : colorStyle(section.color)}
        {...sortable.attributes}
        {...sortable.listeners}
      >
        <GripVertical size={14} className="grip" />
        {props.onSelectAll && <SectionCheck state={props.selectState} onToggle={props.onSelectAll} onPointerDown={stop} />}
        <button className="icon-btn bare" onPointerDown={stop} onClick={props.onToggle} title={section.collapsed ? t("common.expand") : t("common.collapse")}>
          {section.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
        </button>
        <span className={cls + "-name"} onDoubleClick={props.onRename}>
          {sectionName(section)}
        </span>
        <span className="count">{props.count}</span>
        <span className="hover-actions" onPointerDown={stop}>
          {props.onNew && (
            <button className="icon-btn" title={t("sidebar.section.newConversation")} onClick={props.onNew}>
              <Plus size={13} />
            </button>
          )}
          {props.onNewWorktree && (
            <button className="icon-btn" title={t("project.section.newWorktree")} onClick={props.onNewWorktree}>
              <GitBranchPlus size={13} />
            </button>
          )}
          <button className="icon-btn" title={t("sidebar.section.addSub")} onClick={props.onAddSub}>
            <ListPlus size={13} />
          </button>
          <button className="icon-btn" title={t("common.rename")} onClick={props.onRename}>
            <Pencil size={13} />
          </button>
          <ColorPicker compact value={section.color} onChange={props.onColor} title={t("sidebar.section.color")} />
          {props.onDelete && (
            <button className="icon-btn" title={t("sidebar.section.deleteTitle")} onClick={props.onDelete}>
              <Trash2 size={13} />
            </button>
          )}
        </span>
      </div>
      <div ref={zone.setNodeRef} className={cls + "-body"}>
        {!section.collapsed && props.children}
        {!section.collapsed && props.empty && <div className="empty-zone">{t("sidebar.section.dropConversations")}</div>}
      </div>
    </section>
  );
}

/** Case à trois états de l'en-tête d'une section : sélectionne toutes ses conversations. */
function SectionCheck(props: { state: SelectState; onToggle: () => void; onPointerDown: (e: React.PointerEvent) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = props.state === "some";
  }, [props.state]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="section-check"
      checked={props.state === "all"}
      readOnly
      title={props.state === "all" ? t("project.section.deselectAll") : t("project.section.selectAll")}
      onPointerDown={props.onPointerDown}
      onClick={(e) => {
        e.stopPropagation();
        props.onToggle();
      }}
    />
  );
}

// Vue d'un projet : en-tête (nom, couleur, catégorie, actions) et liste des conversations,
// regroupées en sections dans l'ordre choisi, dont la section par défaut (voir src/sections.ts).
// Chaque en-tête de section a une case pour sélectionner toutes ses conversations.

import { memo, useEffect, useMemo, useRef, useState } from "react";
import { useDraggable } from "@dnd-kit/core";
import {
  Archive,
  ClipboardList,
  ExternalLink,
  FileSearch,
  FolderInput,
  FolderOpen,
  Gauge,
  ListChecks,
  NotebookPen,
  ListPlus,
  MessageSquarePlus,
  Pencil,
  Play,
  Plus,
  Search,
  GitBranch,
  GitBranchPlus,
  Handshake,
  Link2,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { api, errorMessage, type Config, type McpServer, type PendingPrompt, type ProjectInfo, type SessionInfo } from "../api";
import type { PromptRun } from "../pendingPrompts";
import { colorStyle, formatDate, isMac, modKey, projectName, relativeDate } from "../util";
import {
  DEFAULT_SECTION_ID,
  addSection,
  conversationColor,
  defaultSection,
  expandSection,
  groupBySection,
  projectSections,
  putConversationInSection,
  sectionName,
  setConversationColor,
  storedSectionId,
  type SectionNode,
} from "../sections";
import { t } from "../i18n";
import { ColorPicker } from "./ColorPicker";
import { ProjectMenu } from "./ProjectMenu";
import { SectionTree, type SectionSelection } from "./SectionTree";
import { useScrollToFocus, type SearchFocus } from "./GlobalSearch";
import { ProjectLanguageDialog, TextPrompt, WorktreePrompt } from "./Dialogs";
import { worktreeNameError } from "../pty";
import { ActivityDot } from "./Activity";
import { useActivities, type Activity } from "../activity";
import { handoffBlocker, useHandoffState } from "../handoff";
import { hubHint, hubOf } from "../hubs";
import { HubLinkIcon } from "./Hubs";
import { ConversationSuggestionIcon } from "./Suggestions";
import { PendingPrompts } from "./PendingPrompts";
import { startWeight } from "../startWeight";

interface Props {
  project: ProjectInfo;
  config: Config;
  terminal: string;
  /** `path` : dossier où relancer (worktree), sinon celui du projet. */
  onLaunch: (sessionId?: string, path?: string) => void;
  /**
   * Nouvelle conversation dans le terminal intégré, rangée dans `sectionId` : bouton « + »
   * de l'en-tête d'une section, ou `null` (section par défaut) pour le bouton principal.
   * `worktree` : dans un nouveau worktree, avec ce nom (vide = nom choisi par Claude Code).
   */
  onNew: (sectionId: string | null, worktree?: string) => void;
  /** Lancements en cours ou échoués des futurs prompts, par id (voir src/pendingPrompts.ts). */
  promptRuns: Record<string, PromptRun>;
  /** Lance un futur prompt dans une nouvelle conversation du projet. */
  onLaunchPrompt: (prompt: PendingPrompt) => void;
  /** Ouvre la conversation dans le terminal intégré. */
  onOpen: (s: SessionInfo) => void;
  onArchive: (s: SessionInfo) => void;
  onTrash: (s: SessionInfo) => void;
  /** Hand off d'une conversation (voir src/handoff.ts). */
  onHandoff: (s: SessionInfo) => void;
  /** « Ajouter à un hub… » : choix du hub et du rôle (voir src/hubs.ts). */
  onAddToHub: (s: SessionInfo) => void;
  /**
   * Archive / met à la Corbeille plusieurs conversations du projet (sélection multiple).
   * Renvoie `false` si l'utilisateur a annulé (la sélection est alors gardée).
   */
  onArchiveMany: (list: SessionInfo[]) => Promise<boolean>;
  onTrashMany: (list: SessionInfo[]) => Promise<boolean>;
  onRename: () => void;
  onColor: (color: string | null) => void;
  onMove: (categoryId: string | null) => void;
  onForget: () => void;
  /** Archive le projet et toutes ses conversations (il disparaît de la barre latérale). */
  onArchiveProject: () => void;
  /** Ouvre la vue Chantier du projet (absent : module inactif ou pas de chantier). */
  onBoard?: () => void;
  onError: (msg: string) => void;
  /** Conversation ouverte depuis la recherche globale : affichée et mise en évidence. */
  focus?: SearchFocus | null;
  /** Modifie la configuration (sections, couleurs des conversations). */
  onConfigChange: (change: (c: Config) => Config) => void;
}

/** Mémorisée : `App` lui passe des fonctions stables et un projet inchangé d'un scan à l'autre. */
export const ProjectView = memo(ProjectViewImpl);

function ProjectViewImpl(props: Props) {
  const { project: p, config } = props;
  const [query, setQuery] = useState("");
  /** Saisie d'un futur prompt ouverte (bouton de l'en-tête ou « + » du bloc « À lancer »). */
  const [addingPrompt, setAddingPrompt] = useState(false);
  const [deep, setDeep] = useState(false);
  const [deepHits, setDeepHits] = useState<Set<string> | null>(null);
  const [searching, setSearching] = useState(false);
  // État de chaque conversation (pastille d'activité).
  const activities = useActivities();

  // Nouvelle recherche quand on change de projet.
  useEffect(() => {
    setQuery("");
    setDeepHits(null);
  }, [p.key]);

  // Conversation ouverte depuis la recherche globale : vide le filtre pour qu'elle soit visible.
  useEffect(() => {
    if (props.focus) setQuery("");
  }, [props.focus]);
  useScrollToFocus(props.focus);

  // Recherche dans le contenu des conversations (côté Rust), avec un petit délai de frappe.
  useEffect(() => {
    if (!deep || query.trim().length < 2) {
      setDeepHits(null);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(() => {
      api
        .searchSessions(p.key, query)
        .then((ids) => !cancelled && setDeepHits(new Set(ids)))
        .catch((e) => !cancelled && props.onError(errorMessage(e)))
        .finally(() => !cancelled && setSearching(false));
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deep, query, p.key]);

  /** Filtre local instantané (titre, premier message, id) + résultats plein texte. */
  const sessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return p.sessions;
    return p.sessions.filter(
      (s) =>
        s.title.toLowerCase().includes(q) ||
        (s.firstPrompt ?? "").toLowerCase().includes(q) ||
        s.id.startsWith(q) ||
        deepHits?.has(s.id),
    );
  }, [p.sessions, query, deepHits]);

  const category = config.categories.find((c) => c.projectKeys.includes(p.key));
  const categoryId = category?.id ?? "";
  const categoryName = category?.name;
  const color = config.projects[p.key]?.color;
  const canLaunch = p.exists && !!p.path;
  const [languageOpen, setLanguageOpen] = useState(false);

  /** Une conversation de worktree se reprend dans le dossier du worktree. */
  const resumePath = (s: SessionInfo) => (s.worktree && s.projectKey !== p.key ? s.worktree.path : undefined);
  const canResume = (s: SessionInfo) => (s.worktree && s.projectKey !== p.key ? s.worktree.exists : canLaunch);

  // « Dans un nouveau worktree » : proposé seulement si le dossier du projet est un dépôt git.
  const [isGit, setIsGit] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setIsGit(false);
    if (canLaunch && p.path) api.isGitRepo(p.path).then((g) => !cancelled && setIsGit(g)).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [p.path, canLaunch]);
  /** Section de la nouvelle conversation en worktree dont on demande le nom (null = section par défaut). */
  const [worktreeFor, setWorktreeFor] = useState<{ sectionId: string | null } | null>(null);

  // ---- Sections -------------------------------------------------------------------------

  const [addingSection, setAddingSection] = useState(false);
  const groups = useMemo(() => groupBySection(config, p.key, sessions), [config, p.key, sessions]);
  const defaultName = sectionName(defaultSection(config, p.key));
  /** Projet sans aucune conversation ni autre section : un message plutôt qu'une section vide. */
  const empty = sessions.length === 0 && groups.sections.length === 1;
  const filtering = query.trim().length > 0;
  const change = props.onConfigChange;

  // ---- Sélection multiple ---------------------------------------------------------------
  // Ctrl+clic ajoute ou retire une conversation, Maj+clic sélectionne une plage (dans l'ordre
  // affiché), la case à cocher fait comme Ctrl+clic. Tant qu'une sélection existe, un simple
  // clic sur une ligne la coche ou la décoche au lieu d'ouvrir la conversation.
  // Limitée au projet affiché ; les conversations provisoires (sans fichier) en sont exclues.

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  /** Point de départ d'une plage Maj+clic : dernière conversation cochée ou décochée. */
  const [anchor, setAnchor] = useState<string | null>(null);
  const [sectionForSelection, setSectionForSelection] = useState(false);

  useEffect(() => {
    setSelected(new Set());
    setAnchor(null);
  }, [p.key]);

  /**
   * Conversations sélectionnées encore présentes (une conversation archivée ou supprimée
   * disparaît d'elle-même). Celles masquées par la recherche restent sélectionnées.
   */
  const selectedSessions = useMemo(() => p.sessions.filter((s) => !s.provisional && selected.has(s.id)), [p.sessions, selected]);
  const selecting = selectedSessions.length > 0;

  /** Conversations sélectionnables, dans l'ordre affiché (sections repliées exclues). */
  const displayed = useMemo(
    () => groups.sections.flatMap((g) => (g.hidden || g.section.collapsed ? [] : g.sessions)).filter((s) => !s.provisional),
    [groups],
  );
  const allDisplayedSelected = displayed.length > 0 && displayed.every((s) => selected.has(s.id));

  const clearSelection = () => {
    setSelected(new Set());
    setAnchor(null);
  };
  const selectAll = () => setSelected((sel) => new Set([...sel, ...displayed.map((s) => s.id)]));

  /** Case d'une section : état (aucune / partielle / toutes) et bascule, section repliée comprise. */
  const sectionState = (list: SessionInfo[]): "none" | "some" | "all" => {
    const ids = list.filter((s) => !s.provisional);
    const n = ids.filter((s) => selected.has(s.id)).length;
    return n === 0 ? "none" : n === ids.length ? "all" : "some";
  };
  const sectionSelection: SectionSelection = {
    selecting,
    state: sectionState,
    toggle: (list) => {
      const ids = list.filter((s) => !s.provisional).map((s) => s.id);
      const all = sectionState(list) === "all";
      setSelected((sel) => {
        const next = new Set(sel);
        for (const id of ids) {
          if (all) next.delete(id);
          else next.add(id);
        }
        return next;
      });
    },
  };

  /** Clic sur la case à cocher (`toggle`) ou sur la ligne d'une conversation. */
  const selectClick = (s: SessionInfo, e: React.MouseEvent, toggle: boolean) => {
    const from = anchor ? displayed.findIndex((x) => x.id === anchor) : -1;
    const to = displayed.findIndex((x) => x.id === s.id);
    if (e.shiftKey && from >= 0 && to >= 0) {
      // Plage, comme dans l'Explorateur : remplace la sélection (Ctrl+Maj : s'y ajoute).
      const range = displayed.slice(Math.min(from, to), Math.max(from, to) + 1).map((x) => x.id);
      setSelected((sel) => new Set([...(e.ctrlKey || e.metaKey ? sel : []), ...range]));
      return;
    }
    if (!toggle && !(e.ctrlKey || e.metaKey || e.shiftKey)) return;
    setSelected((sel) => {
      const next = new Set(sel);
      if (next.has(s.id)) next.delete(s.id);
      else next.add(s.id);
      return next;
    });
    setAnchor(s.id);
  };

  // Échap vide la sélection (sauf si un menu ou une boîte de dialogue est ouvert : Échap le ferme).
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector(".popover, .modal-backdrop")) return;
      setSelected(new Set());
      setAnchor(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting]);

  /**
   * Range des conversations dans une section (`null` = section par défaut) et la déplie, pour
   * que les conversations déplacées (souvent encore sélectionnées) restent visibles.
   */
  const putInSection = (cfg: Config, sectionId: string | null, ids: string[]) => {
    const next = ids.reduce((c, id) => putConversationInSection(c, p.key, storedSectionId(sectionId), id), cfg);
    // La section et ses ancêtres sont dépliées.
    return expandSection(next, p.key, sectionId ?? DEFAULT_SECTION_ID);
  };

  /**
   * Conversations à faire défiler jusqu'à l'écran une fois arrivées dans leur section
   * (après un déplacement) : `center` pour le menu « Ranger dans une section », `nearest`
   * après un glisser-déposer (la cible est déjà sous les yeux).
   */
  const [reveal, setReveal] = useState<{ sectionId: string; ids: string[]; block: ScrollLogicalPosition } | null>(null);
  const moveTo = (sectionId: string | null, ids: string[], block: ScrollLogicalPosition) => {
    change((c) => putInSection(c, sectionId, ids));
    setReveal({ sectionId: sectionId ?? DEFAULT_SECTION_ID, ids, block });
  };

  useEffect(() => {
    if (!reveal) return;
    // La configuration se met à jour après coup : on attend que les lignes soient dans la section.
    const zone = document.querySelector(`[data-section-id="${window.CSS.escape(reveal.sectionId)}"]`);
    const rows = reveal.ids
      .map((id) => zone?.querySelector(`[data-session-id="${window.CSS.escape(id)}"]`))
      .filter((el): el is Element => !!el);
    if (rows.length > 0) {
      rows[0].scrollIntoView({ block: reveal.block, behavior: "smooth" });
      setReveal(null);
      return;
    }
    // Conversations masquées (recherche) : on abandonne.
    const timer = window.setTimeout(() => setReveal(null), 1500);
    return () => window.clearTimeout(timer);
  }, [reveal, groups]);

  /** Couleur commune des conversations sélectionnées (aucune si elles diffèrent). */
  const selectionColor = useMemo(() => {
    const colors = new Set(selectedSessions.map((s) => conversationColor(config, s.id)));
    return colors.size === 1 ? [...colors][0] : null;
  }, [selectedSessions, config]);

  const bulk = async (run: (list: SessionInfo[]) => Promise<boolean>) => {
    if (await run(selectedSessions)) clearSelection();
  };

  /** Conversations déplacées en glissant `id` : toute la sélection si elle en fait partie. */
  const draggedIds = (id: string) => (selected.has(id) && selecting ? selectedSessions.map((s) => s.id) : [id]);

  const row = (s: SessionInfo, dragged: SessionInfo | undefined) => (
    <SessionRow
      key={s.id}
      session={s}
      color={conversationColor(config, s.id)}
      activity={activities.get(s.id)}
      canLaunch={canResume(s)}
      selected={!s.provisional && selected.has(s.id)}
      selecting={selecting}
      dimmed={!!dragged && draggedIds(dragged.id).length > 1 && selected.has(s.id)}
      onSelect={(e, toggle) => selectClick(s, e, toggle)}
      onLaunch={() => props.onLaunch(s.id, resumePath(s))}
      onOpen={() => props.onOpen(s)}
      terminal={props.terminal}
      onArchive={() => props.onArchive(s)}
      onTrash={() => props.onTrash(s)}
      onColor={(c) => change((cfg) => setConversationColor(cfg, s.id, c))}
      onHandoff={() => props.onHandoff(s)}
      config={config}
      onAddToHub={() => props.onAddToHub(s)}
    />
  );

  return (
    <main className="main">
      <header className="project-header" style={colorStyle(color)}>
        <div className="project-title">
          <h2>{projectName(p, config)}</h2>
          <button className="icon-btn" title={t("project.header.rename")} onClick={props.onRename}>
            <Pencil size={15} />
          </button>
        </div>
        <div className="project-subline">
          <button
            className="project-path"
            title={isMac ? t("project.header.openInFinder") : t("project.header.openInExplorer")}
            disabled={!canLaunch}
            onClick={() => p.path && api.openFolder(p.path).catch((e) => props.onError(errorMessage(e)))}
          >
            <FolderOpen size={13} /> {p.path ?? t("project.header.unknownPath")}
          </button>
          {categoryName && (
            <span className="tag project-category" title={t("project.header.category")}>
              {categoryName}
            </span>
          )}
          <StartWeight sessions={p.sessions} path={canLaunch ? p.path : null} />
        </div>
        <div className="project-actions">
          <button
            className="btn primary"
            disabled={!canLaunch}
            onClick={() => props.onNew(null)}
            title={t("project.header.newConversationHint", { section: defaultName })}
          >
            <MessageSquarePlus size={15} /> {t("project.header.newConversation")}
          </button>
          {isGit && (
            <button
              className="btn ghost"
              disabled={!canLaunch}
              onClick={() => setWorktreeFor({ sectionId: null })}
              title={t("project.header.newWorktreeHint")}
            >
              <GitBranchPlus size={14} /> {t("project.header.newWorktree")}
            </button>
          )}
          <button className="btn ghost" onClick={() => setAddingPrompt(true)} title={t("pendingPrompts.addHint")}>
            <NotebookPen size={14} /> {t("pendingPrompts.add")}
          </button>
          {props.onBoard && (
            <button className="btn ghost" onClick={props.onBoard} title={t("chantier.entry.openHint")}>
              <ClipboardList size={14} /> {t("chantier.entry.open")}
            </button>
          )}
          <ProjectMenu
            config={config}
            color={color}
            categoryId={categoryId}
            canForget={p.sessions.length === 0}
            onColor={props.onColor}
            onMove={props.onMove}
            onLanguage={canLaunch ? () => setLanguageOpen(true) : undefined}
            onArchive={props.onArchiveProject}
            onForget={props.onForget}
          />
        </div>
      </header>

      {!p.exists && (
        <div className="banner warn">
          <TriangleAlert size={15} /> {t("project.missingFolder")}
        </div>
      )}

      <div className="search-bar">
        <Search size={15} />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("project.search.placeholder")} />
        {query && (
          <button className="icon-btn" onClick={() => setQuery("")} title={t("common.clear")}>
            <X size={14} />
          </button>
        )}
        <label className={"toggle" + (deep ? " on" : "")} title={t("project.search.inContentHint")}>
          <input type="checkbox" checked={deep} onChange={(e) => setDeep(e.target.checked)} />
          <FileSearch size={14} /> {t("project.search.inContent")} {searching && "…"}
        </label>
        <button
          className="icon-btn"
          disabled={displayed.length === 0 || allDisplayedSelected}
          onClick={selectAll}
          title={t("project.search.selectAllHint", { mod: modKey })}
        >
          <ListChecks size={15} />
        </button>
        <button className="btn small" onClick={() => setAddingSection(true)} title={t("sidebar.section.addHint")}>
          <ListPlus size={14} /> {t("sidebar.section.add")}
        </button>
      </div>

      <div className="session-list">
        <PendingPrompts projectKey={p.key} adding={addingPrompt} onAddingChange={setAddingPrompt} config={config} onConfigChange={change} runs={props.promptRuns} canLaunch={p.exists} onLaunch={props.onLaunchPrompt} />
        {empty && (
          <div className="empty">{p.sessions.length === 0 ? t("project.list.empty") : t("project.list.noMatch")}</div>
        )}
        <SectionTree
          variant="main"
          config={config}
          projectKey={p.key}
          groups={groups}
          onConfigChange={change}
          renderSession={row}
          renderSessionOverlay={(s) => {
            const count = draggedIds(s.id).length;
            return (
              <div className="session-row overlay" style={colorStyle(conversationColor(config, s.id))}>
                <div className="session-title">{s.title}</div>
                {count > 1 && <span className="badge drag-count">{t("project.drag.count", { count })}</span>}
              </div>
            );
          }}
          // Une conversation sélectionnée emmène toute la sélection.
          draggedIds={draggedIds}
          onMoveConversations={(target, ids) => moveTo(storedSectionId(target), ids, "nearest")}
          onNew={canLaunch ? (sectionId) => props.onNew(sectionId) : undefined}
          onNewWorktree={canLaunch && isGit ? (sectionId) => setWorktreeFor({ sectionId }) : undefined}
          selection={sectionSelection}
          // Recherche en cours ou projet vide : les sections sans conversation (sous-sections comprises) sont masquées.
          hideEmpty={filtering || empty}
          addingSection={addingSection}
          onAddingSectionChange={setAddingSection}
        />
      </div>

      {selecting && (
        <div className="selection-bar">
          <span className="selection-count">
            {t("project.selection.count", { count: selectedSessions.length })}
          </span>
          <button className="btn small ghost" disabled={allDisplayedSelected} onClick={selectAll} title={t("project.selection.selectAllHint")}>
            {t("project.selection.selectAll")}
          </button>
          <button className="btn small ghost" onClick={clearSelection} title={t("project.selection.clearHint")}>
            {t("project.selection.clear")}
          </button>
          <span className="selection-spacer" />
          <SectionMenu
            sections={groups.sections}
            onPick={(sectionId) => moveTo(storedSectionId(sectionId), selectedSessions.map((s) => s.id), "center")}
            onNew={() => setSectionForSelection(true)}
          />
          <ColorPicker
            value={selectionColor}
            onChange={(color) => change((c) => selectedSessions.reduce((cfg, s) => setConversationColor(cfg, s.id, color), c))}
            title={t("common.color")}
          />
          <button className="btn small" onClick={() => bulk(props.onArchiveMany)}>
            <Archive size={13} /> {t("common.archive")}
          </button>
          <button className="btn small danger" onClick={() => bulk(props.onTrashMany)}>
            <Trash2 size={13} /> {t("common.trash")}
          </button>
        </div>
      )}

      {worktreeFor && (
        <WorktreePrompt
          validate={worktreeNameError}
          onClose={() => setWorktreeFor(null)}
          onSubmit={(name) => {
            props.onNew(worktreeFor.sectionId, name);
            setWorktreeFor(null);
          }}
        />
      )}
      {sectionForSelection && (
        <TextPrompt
          title={t("sidebar.section.newTitle")}
          label={t("common.name")}
          onClose={() => setSectionForSelection(false)}
          onSubmit={(name) => {
            const ids = selectedSessions.map((s) => s.id);
            change((c) => {
              const next = addSection(c, p.key, name);
              const list = projectSections(next, p.key);
              const created = list[list.length - 1];
              if (!created) return next;
              setReveal({ sectionId: created.id, ids, block: "center" });
              return putInSection(next, created.id, ids);
            });
            setSectionForSelection(false);
          }}
        />
      )}
      {languageOpen && p.path && (
        <ProjectLanguageDialog path={p.path} onError={(e) => props.onError(errorMessage(e))} onClose={() => setLanguageOpen(false)} />
      )}
    </main>
  );
}

/**
 * « Départ : ~38 k jetons » : médiane des poids de départ des dernières conversations, avec en
 * infobulle ce qui le compose, comment l'alléger et les serveurs MCP déclarés pour le projet.
 */
const StartWeight = memo(function StartWeight(props: { sessions: SessionInfo[]; path: string | null }) {
  const weight = useMemo(() => startWeight(props.sessions), [props.sessions]);
  const [servers, setServers] = useState<McpServer[]>([]);
  useEffect(() => {
    let cancelled = false;
    setServers([]);
    if (props.path) api.mcpServers(props.path).then((list) => !cancelled && setServers(list)).catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [props.path]);
  if (!weight) return null;
  const source: Record<McpServer["source"], (name: string) => string> = {
    user: (name) => t("project.header.mcpSource.user", { name }),
    local: (name) => t("project.header.mcpSource.local", { name }),
    project: (name) => t("project.header.mcpSource.project", { name }),
  };
  const hint = [
    t("project.header.startWeightHint", { count: weight.count }),
    servers.length > 0 && t("project.header.startWeightMcp", { servers: servers.map((s) => source[s.source](s.name)).join(", ") }),
    t("project.header.startWeightAdvice"),
  ]
    .filter(Boolean)
    .join("\n\n");
  return (
    <span className="project-start-weight" title={hint}>
      <Gauge size={12} /> {t("project.header.startWeight", { tokens: Math.max(1, Math.round(weight.tokens / 1000)) })}
    </span>
  );
});

/** Menu « Ranger dans une section… » de la barre de sélection. */
function SectionMenu(props: { sections: SectionNode[]; onPick: (sectionId: string | null) => void; onNew: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Fermeture au clic à l'extérieur ou sur Échap (comme le sélecteur de couleur).
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const pick = (run: () => void) => {
    setOpen(false);
    run();
  };
  return (
    <div className="color-picker" ref={ref}>
      <button className="btn small" onClick={() => setOpen((o) => !o)}>
        <FolderInput size={13} /> {t("project.sectionMenu.moveTo")}
      </button>
      {open && (
        <div className="popover menu">
          {props.sections.map(({ section: s, depth }) => (
            <button key={s.id} className="menu-item" style={{ paddingLeft: 10 + depth * 14 }} onClick={() => pick(() => props.onPick(s.id))}>
              <span className="swatch-dot" style={{ background: s.color ?? "transparent" }} /> {sectionName(s)}
            </button>
          ))}
          <div className="menu-separator" />
          <button className="menu-item" onClick={() => pick(props.onNew)}>
            <Plus size={13} /> {t("project.sectionMenu.newSection")}
          </button>
        </div>
      )}
    </div>
  );
}

function SessionRow(props: {
  session: SessionInfo;
  color: string | null;
  /** État de la conversation (absent : fermée). */
  activity?: Activity;
  canLaunch: boolean;
  /** Fait partie de la sélection multiple. */
  selected: boolean;
  /** Une sélection existe : la case à cocher reste visible et un clic coche au lieu d'ouvrir. */
  selecting: boolean;
  /** Emmenée avec la sélection en cours de glisser-déposer. */
  dimmed: boolean;
  /** Clic de sélection : `toggle` pour la case à cocher, sinon selon Ctrl / Maj. */
  onSelect: (e: React.MouseEvent, toggle: boolean) => void;
  onLaunch: () => void;
  /** Ouvre la conversation dans le terminal intégré. */
  onOpen: () => void;
  /** Nom du terminal externe, pour l'info-bulle. */
  terminal: string;
  onArchive: () => void;
  onTrash: () => void;
  onColor: (c: string | null) => void;
  /** Hand off (disponible quand la conversation est « à toi »). */
  onHandoff: () => void;
  config: Config;
  /** « Ajouter à un hub… ». */
  onAddToHub: () => void;
}) {
  const { session: s, canLaunch } = props;
  const handoffReason = handoffBlocker(props.activity, useHandoffState(s.id));
  const drag = useDraggable({ id: "v:" + s.id });
  // Les boutons ne doivent pas déclencher le glisser-déposer.
  const stop = (e: React.PointerEvent) => e.stopPropagation();
  const onClick = (e: React.MouseEvent) => {
    // Une conversation provisoire (sans fichier) ne se sélectionne pas.
    if (!s.provisional && (props.selecting || e.ctrlKey || e.metaKey || e.shiftKey)) props.onSelect(e, props.selecting);
    else if (!props.selecting && canLaunch) props.onOpen();
  };
  return (
    <div
      ref={drag.setNodeRef}
      data-session-id={s.id}
      className={"session-row" + (props.color ? " colored" : "") + (props.selected ? " selected" : "") + (props.selecting ? " selecting" : "")}
      style={{ ...colorStyle(props.color), opacity: drag.isDragging || props.dimmed ? 0.35 : 1 }}
      onClick={onClick}
      // Maj+clic : pas de sélection de texte.
      onMouseDown={(e) => e.shiftKey && e.preventDefault()}
      {...drag.attributes}
      {...drag.listeners}
    >
      {s.provisional ? (
        <span className="session-check" />
      ) : (
        <input
          type="checkbox"
          className="session-check"
          checked={props.selected}
          readOnly
          title={t("project.session.selectHint", { mod: modKey })}
          onPointerDown={stop}
          onClick={(e) => {
            e.stopPropagation();
            props.onSelect(e, true);
          }}
        />
      )}
      {/* Pastille d'activité : elle garde ses propres couleurs, séparée de la couleur de
          la conversation (le fond de la ligne). */}
      <ActivityDot activity={props.activity} />
      <div className="session-main">
        <div className="session-title" title={s.firstPrompt ?? s.title}>
          {s.title}
          <HubLinkIcon config={props.config} sessionId={s.id} />
          <ConversationSuggestionIcon sessionId={s.id} />
        </div>
        {s.provisional ? (
          <div className="session-meta">
            <span>{t("project.session.provisional")}</span>
            {s.worktree && (
              <span className="badge worktree" title={t("project.session.newWorktreeHint", { path: s.worktree.path })}>
                <GitBranch size={11} /> {t("project.session.worktree", { name: s.worktree.name })}
              </span>
            )}
            <span className="session-id">{s.id.slice(0, 8)}</span>
          </div>
        ) : (
        <div className="session-meta">
          <span title={t("project.session.createdAt", { date: formatDate(s.createdAt) })}>{formatDate(s.updatedAt)}</span>
          <span className="dot">·</span>
          <span>{relativeDate(s.updatedAt)}</span>
          <span className="dot">·</span>
          <span>{t("project.session.messages", { count: s.messageCount })}</span>
          {s.worktree && (
            <span
              className={"badge worktree" + (s.worktree.exists ? "" : " gone")}
              title={s.worktree.exists ? s.worktree.path : t("project.session.worktreeGoneHint", { path: s.worktree.path })}
            >
              <GitBranch size={11} />{" "}
              {s.worktree.exists ? t("project.session.worktree", { name: s.worktree.name }) : t("project.session.worktreeGone", { name: s.worktree.name })}
            </span>
          )}
          {s.skippedLines > 0 && (
            <span className="warn" title={t("project.session.skippedLinesHint")}>
              · {t("project.session.skippedLines", { count: s.skippedLines })}
            </span>
          )}
          <span className="session-id">{s.id.slice(0, 8)}</span>
        </div>
        )}
      </div>
      {/* Les clics des boutons ne remontent pas à la ligne (sinon la conversation s'ouvrirait deux fois). */}
      <div className="session-actions" onPointerDown={stop} onClick={(e) => e.stopPropagation()}>
        <button className="btn small primary" disabled={!canLaunch} onClick={props.onOpen} title={t("project.session.resumeHint")}>
          <Play size={13} /> {t("project.session.resume")}
        </button>
        {/* Sans fichier, rien d'autre n'est possible : reprise externe, archive, Corbeille. */}
        {!s.provisional && (
        <>
        <button className="icon-btn" disabled={!canLaunch} onClick={props.onLaunch} title={t("project.session.externalTerminal", { terminal: props.terminal })}>
          <ExternalLink size={15} />
        </button>
        <ColorPicker compact value={props.color} onChange={props.onColor} title={t("project.session.color")} />
        <button
          className="icon-btn"
          disabled={!!handoffReason}
          title={handoffReason ? t("project.session.handoffBlocked", { reason: handoffReason }) : t("project.session.handoffHint")}
          onClick={props.onHandoff}
        >
          <Handshake size={15} />
        </button>
        <button className="icon-btn" title={hubButtonTitle(props.config, s.id)} onClick={props.onAddToHub}>
          <Link2 size={15} />
        </button>
        <button className="icon-btn" title={t("common.archive")} onClick={props.onArchive}>
          <Archive size={15} />
        </button>
        <button className="icon-btn danger" title={t("project.session.trash")} onClick={props.onTrash}>
          <Trash2 size={15} />
        </button>
        </>
        )}
      </div>
    </div>
  );
}

/** Info-bulle du bouton « Ajouter à un hub… » (hub et rôle actuels, le cas échéant). */
function hubButtonTitle(config: Config, sessionId: string): string {
  const found = hubOf(config, sessionId);
  return found ? t("project.hub.change", { hint: hubHint(found.hub, found.role) }) : t("project.hub.add");
}

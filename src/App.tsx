// Composant racine : charge les données, garde la configuration et relie les vues au backend.

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  api,
  ERR_ACTIVE,
  isUiError,
  errorMessage,
  type ArchiveEntry,
  type Category,
  type Config,
  type Hub,
  type PendingPrompt,
  type ProjectInfo,
  type SessionInfo,
  type SearchHit,
  type CheckDrift,
  type ProjectCheck,
  type SessionHits,
  type SkillListing,
  type SkillProposal,
  type WorktreeInfo,
} from "./api";
import { Sidebar, type Selection } from "./components/Sidebar";
import { ProjectView } from "./components/ProjectView";
import { ArchivesView } from "./components/ArchivesView";
import { UsageView } from "./components/UsageView";
import { SkillsView } from "./components/SkillsView";
import { GlobalSearch } from "./components/GlobalSearch";
import { NewProjectDialog, TextPrompt, WorktreeOfferDialog } from "./components/Dialogs";
import { modKey, newId, projectShown, worktreePath } from "./util";
import { baseName, projectLabel as pathLabel, projectName, relativeDate } from "./format";
import { TerminalStack, TerminalTabBar, type ConversationHost, type OpenTerminal, type TabInfo } from "./components/TerminalTabs";
import { Toasts } from "./components/Toasts";
import { showError, toast } from "./toasts";
import { initialView, shownSelection, viewReducer, type TabOwner } from "./view";
import { moveGroup, removeTab, sortBySessionOrder } from "./tabGroups";
import { HubView } from "./components/HubView";
import { PendingPromptDialog } from "./components/PendingPrompts";
import { ConversationLinksContext, messagesApi } from "./messages";
import { forgetNewSession, isTerminalRunning, killTerminal, prepareNewSession, ptyApi, worktreeNameError, type NewSessionOptions, type SessionRights } from "./pty";
import { keptAwake, setKeepAwake, sleepDelayFor } from "./sleep";
import { putConversationAfter, putConversationInSection } from "./sections";
import { addPendingPrompt, removePendingPrompt, type PromptRun } from "./pendingPrompts";
import { awaitsBackground, getActivities, getActivity, interruptionWarning, isAgentBusy } from "./activity";
import { answerDrifts, projectChecks, searchChecks, setProjectChecks } from "./checks";
import { autoFixSettings } from "./autoFix";
import { isAutoFixing } from "./autoFixLoop";
import { startNotifications, type NotifyTarget } from "./notify";
import {
  ACTION_HUB,
  RULE_WORKTREE,
  cacheAlertThreshold,
  dismissLocal,
  dismissSuggestion,
  hubSuggestionData,
  isRuleEnabled,
  muteCacheAlert,
  noteTyping,
  type ColdInfo,
  type Suggestion,
} from "./suggestions";
import { SettingsDialog, type SettingsTab } from "./components/Settings";
import type { ReviewersFocus } from "./modules/review/ReviewSettings";
import { InputError, ShowThinkingContext } from "./components/ConversationView";
import { startThreadSender } from "./changeThreads";
import { reviewEnabled } from "./modules/review/settings";
import { EVT_REVIEW_RESUME, knownReviews, onLoopFinished, opensDiffWindow, recoverOrphanLoops, resumeReview, reviewerTitle, reviewOfReviewer, startReview } from "./modules/review/loop";
import { onShowPassage, openChangesWindow, useHasChanges, type Passage } from "./changes";
import { openReviewWindow } from "./modules/review/window";
import { EVT_REVIEW_APPROVED } from "./modules/review/ApproveBar";
import { ExecutorDialog, HubDialog, type ExecutorRequest, type HubActions, type HubChoice } from "./components/Hubs";
import { activeHubs, coordinatorOf, defaultRole, executorBlocker, executorFirstMessage, hubOf } from "./hubs";
import {
  endHandoff,
  handoffBlocker,
  handoffPrompt,
  isHandoffRunning,
  parentOf,
  requestSummary,
  sendWhenReady,
  successorOf,
  type HandoffLineage,
} from "./handoff";
import { cancelAnalysis, isAnalysing, onAnalysisDone, runAnalysis } from "./modules/skills/analysis";
import { skillSettings, skillsEnabled } from "./modules/skills/settings";
import { chantierEnabled } from "./modules/chantier/settings";
import { ChantierView } from "./modules/chantier/ChantierView";
import { lotSection } from "./modules/chantier/launch";
import { linkConversation, ticketConversations, unlinkConversation } from "./modules/chantier/links";
import { startQueueRunner, type QueueHost } from "./modules/chantier/queueRunner";
import { isQueueConversation, useQueues } from "./modules/chantier/queueStore";
import { scheduledTasksEnabled } from "./modules/scheduledTasks/settings";
import { ScheduledTasksView } from "./modules/scheduledTasks/ScheduledTasksView";
import { isRunConversation, isTaskConversation, updateScheduledTasks, useScheduledTasks } from "./modules/scheduledTasks/store";
import { checkDue, startRunner, type RunHost } from "./modules/scheduledTasks/runner";
import { withoutProject } from "./modules/scheduledTasks/task";
import { SkillsDialog, SkillsReminder } from "./modules/skills/SkillProposals";
import { resolveLanguage, t, useLanguage, type MessageKey } from "./i18n";
import { confirmWarning } from "./confirm";
import { currentAccount, logout, openLogin, refreshAccount } from "./account";
import { LoginHost } from "./components/Account";
import { invalidateScans, rescan, useScan } from "./scanStore";
import { getConfig, setConfig, updateConfig as saveConfigChange, useConfig } from "./configStore";
import { useStable } from "./useStable";
import { exportConversation } from "./conversationExport";
import { arrangeCopies, type CopyInfo, type CopyTitleCache } from "./duplicate";
import { CommandPalette } from "./components/CommandPalette";
import { checkForUpdates } from "./components/UpdateButton";
import type { Command } from "./palette";
import { applyLanguage, pendingCount, startTranslation, translationRunning } from "./i18n/translate";

/** Titre provisoire d'une nouvelle conversation, en attendant celui de son fichier. */
const newConversationTitle = () => t("app.newConversationTitle");

/** Liste à puces des titres (8 au plus), pour les confirmations. */
const titleList = (l: SessionInfo[]) =>
  l.slice(0, 8).map((s) => `• ${s.title}`).join("\n") + (l.length > 8 ? "\n" + t("app.andMore", { count: l.length - 8 }) : "");

/** Les 5 premières lignes, puis « … et N autre(s) ». */
const shortList = (l: string[]) => l.slice(0, 5).join("\n") + (l.length > 5 ? "\n" + t("app.andMore", { count: l.length - 5 }) : "");

/** Textes de l'archivage d'un projet ou d'un hub (voir `archiveGroup`). */
type GroupTexts = Record<"closeTabsFirst" | "archiveConfirm" | "archiveTitle" | "notArchived" | "archived", MessageKey>;
const PROJECT_TEXTS: GroupTexts = {
  closeTabsFirst: "app.project.closeTabsFirst",
  archiveConfirm: "app.project.archiveConfirm",
  archiveTitle: "app.project.archiveTitle",
  notArchived: "app.project.notArchived",
  archived: "app.project.archived",
};
const HUB_TEXTS: GroupTexts = {
  closeTabsFirst: "app.hub.closeTabsFirst",
  archiveConfirm: "app.hub.archiveConfirm",
  archiveTitle: "app.hub.archiveTitle",
  notArchived: "app.hub.notArchived",
  archived: "app.hub.archived",
};
type RestoreResult = Awaited<ReturnType<typeof api.restoreProject>>;

/** Boîte de dialogue ouverte (une seule à la fois). */
type DialogState =
  | { kind: "newCategory" }
  | { kind: "renameCategory"; category: Category }
  | { kind: "renameProject"; project: ProjectInfo }
  | { kind: "newProject" }
  | { kind: "settings"; tab?: SettingsTab; reviewers?: ReviewersFocus; project?: string }
  | { kind: "skills" }
  | { kind: "newHub" }
  | { kind: "renameHub"; hub: Hub }
  | { kind: "addToHub"; session: SessionInfo }
  | { kind: "addExecutor"; hubId: string }
  | { kind: "hubFromExchange"; from: string; to: string }
  | { kind: "addPendingPrompt"; projectKey: string }
  | { kind: "worktreeOffer"; projectKey: string; path: string; sectionId: string | null; count: number; prompt?: PendingPrompt }
  | null;

/**
 * Nouvelle conversation lancée par l'app dont le fichier n'existe pas encore : affichée tout de
 * suite dans son projet (titre provisoire), puis rangée une fois `claude` démarré (`place` et
 * `hubId` sont alors consommés). Oubliée quand son fichier apparaît ou qu'elle est abandonnée.
 */
interface PendingLaunch {
  session: SessionInfo;
  /** Section où la ranger (`after` : copie, juste après l'originale ; `ticket` : ticket du Chantier à lier, voir links.ts). */
  place: { sectionId: string | null; after?: string; ticket?: string } | null;
  /** Hub où la ranger comme exécutant (« + Exécutant »). */
  hubId?: string;
}

export default function App() {
  // Changement de langue : toute l'interface se redessine.
  useLanguage();
  // Projets et conversations : store à part (src/scanStore.ts), objets inchangés conservés.
  const scan = useScan();
  const config = useConfig();
  // Zone principale : vue sélectionnée, recherche et onglet affiché (voir src/view.ts).
  const [view, dispatch] = useReducer(viewReducer, initialView);
  const { searchOpen, focus: searchFocus, activeTab: activeTerminal } = view;

  // Langue de l'interface (voir src/i18n/translate.ts) : chargée au démarrage et à chaque choix
  // dans les réglages ; jamais choisie, celle du système si l'app la livre (anglais), sinon le
  // français. Une langue traduite par Claude dont des textes manquent ou ont changé (nouvelle
  // version de l'app) est complétée en arrière-plan, une fois par lancement ; en attendant, ces
  // textes s'affichent en français.
  const languageCode = resolveLanguage(config?.language);
  const configLoaded = config !== null;
  const languageCompleted = useRef(new Set<string>());
  useEffect(() => {
    if (!configLoaded) return;
    applyLanguage(languageCode).then(async () => {
      if (!languageCode || languageCompleted.current.has(languageCode) || translationRunning()) return;
      languageCompleted.current.add(languageCode);
      if ((await pendingCount(languageCode)) > 0) await startTranslation(languageCode, languageCode);
    }).catch(() => {});
  }, [languageCode, configLoaded]);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [loading, setLoading] = useState(false);
  // Recherche globale : texte cherché, gardé au retour.
  const [searchQuery, setSearchQuery] = useState("");

  // Raccourcis, jamais par-dessus une boîte de dialogue : Ctrl+Maj+F (⌘+Maj+F sur Mac) ouvre la
  // recherche globale, Ctrl+K (⌘K) la palette de commandes (voir src/components/CommandPalette.tsx).
  // Écoutés à la capture, pour passer avant le terminal intégré. Seule l'ouverture de la palette
  // redessine l'app : la frappe reste dans la palette.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const dialogOpen = dialog !== null;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (e.shiftKey && key === "f") {
        e.preventDefault();
        if (!dialogOpen) dispatch({ type: "openSearch" });
      } else if (!e.shiftKey && key === "k") {
        e.preventDefault();
        e.stopPropagation();
        setPaletteOpen((open) => !open && !dialogOpen);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dialogOpen]);
  const closePalette = useCallback(() => setPaletteOpen(false), []);

  // Terminal intégré : conversations ouvertes (onglets).
  const [terminals, setTerminals] = useState<OpenTerminal[]>([]);
  // « Changements » dans la palette : l'onglet affiché est-il sous git ou Perforce ?
  const paletteChanges = useHasChanges(paletteOpen ? terminals.find((x) => x.sessionId === activeTerminal)?.cwd : null);
  /** Nouvelles conversations sans fichier, par identifiant (voir `PendingLaunch`). */
  const [launches, setLaunches] = useState<ReadonlyMap<string, PendingLaunch>>(() => new Map());
  /** Copies faites par « Dupliquer » dans cette session de l'app (voir src/duplicate.ts). */
  const [copies, setCopies] = useState<ReadonlyMap<string, CopyInfo>>(() => new Map());
  const copyTitles = useRef<CopyTitleCache>(new Map());
  /** Moment où l'app a fermé son propre terminal pour une conversation (voir ticket 09). */
  const releasedAt = useRef(new Map<string, number>());
  /** Conversations en cours d'ouverture (vérification « ouverte ailleurs » en attente). */
  const opening = useRef(new Set<string>());

  /** Relit les projets et conversations (rapide grâce au cache du backend). */
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await rescan();
    } catch (e) {
      showError(e);
    } finally {
      setLoading(false);
    }
  }, []);

  // Chargement initial + rafraîchissement automatique quand Claude Code écrit une session.
  useEffect(() => {
    api.getConfig().then(setConfig).catch(showError);
    refresh();
    const unlisten = listen("sessions-changed", () => {
      rescan().catch(() => {});
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, [refresh]);

  /** Modifie la configuration (voir src/configStore.ts) ; un échec d'enregistrement est signalé. */
  /** Projets dont Claude cherche les vérifications (voir askChecks). */
  const checkSearches = useRef(new Set<string>());
  const updateConfig = useCallback((change: (c: Config) => Config) => saveConfigChange(change).catch(showError), []);

  /** Futurs prompts en cours de lancement ou échoués, par id (voir src/pendingPrompts.ts). */
  const [promptRuns, setPromptRuns] = useState<Record<string, PromptRun>>({});
  const setPromptRun = useCallback((id: string, run: PromptRun | null) => {
    setPromptRuns((runs) => {
      const next = { ...runs };
      if (run) next[id] = run;
      else delete next[id];
      return next;
    });
  }, []);

  // Fermeture de l'app alors qu'un terminal tourne : le backend suspend la fermeture
  // et demande confirmation ici.
  // Compte Anthropic : lu au démarrage (bandeau « Non connecté » de la barre latérale).
  useEffect(() => void refreshAccount(), []);

  useEffect(() => {
    const unlisten = listen("pty-close-requested", async () => {
      // Comme pour un onglet : on ne demande que si quitter interromprait un agent au travail
      // ou une action en attente de permission.
      const busy = [...getActivities().values()].filter((a) => interruptionWarning(a)).length;
      if (busy === 0) {
        ptyApi.quit();
        return;
      }
      const ok = await confirmWarning(t("app.quit.busy", { count: busy }), t("app.quit.title"), t("app.quit.ok"));
      if (ok) ptyApi.quit();
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  // Propositions de skills (module Skills, voir src/modules/skills/) : relues au démarrage,
  // toutes les heures, après chaque analyse de fin de conversation et quand leurs réglages
  // changent. Module désactivé : ni rappel, ni fenêtre (les propositions sont conservées).
  const [skillListing, setSkillListing] = useState<SkillListing | null>(null);
  const refreshSkills = useCallback(() => {
    api.skillsList().then(setSkillListing).catch(() => {});
  }, []);
  const skillWindow = config?.modules.skills.windowDays;
  const skillThreshold = config?.modules.skills.threshold;
  useEffect(() => {
    refreshSkills();
  }, [refreshSkills, skillWindow, skillThreshold]);
  useEffect(() => {
    const timer = setInterval(refreshSkills, 60 * 60_000);
    const unsubscribe = onAnalysisDone(refreshSkills);
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [refreshSkills]);

  // Archives anciennes mises à la Corbeille par le backend (voir src-tauri/src/archive_purge.rs) :
  // bilan en attente pris au chargement puis à chaque purge.
  useEffect(() => {
    const take = () =>
      api
        .archivePurgeReport()
        .then((r) => {
          if (!r) return;
          if (r.config) setConfig(r.config);
          if (r.trashed > 0 || r.forgotten > 0) toast(t("app.archive.autoTrashed", { count: r.trashed, days: r.days }));
          if (r.errors.length > 0) toast(t("app.archive.autoTrashErrors", { count: r.errors.length, list: shortList(r.errors.map(errorMessage)) }), true);
          if (r.failure) showError(r.failure);
        })
        .catch(showError);
    const unlisten = listen("archives-purged", take);
    take();
    return () => void unlisten.then((u) => u());
  }, []);

  /** Identifiants des conversations qui ont un fichier. */
  const knownIds = useMemo(() => new Set((scan?.projects ?? []).flatMap((p) => p.sessions.map((s) => s.id))), [scan]);

  // Le fichier d'une nouvelle conversation est apparu : son vrai titre prend le relais, ses
  // options de lancement ne servent plus.
  useEffect(() => {
    const found = [...launches.keys()].filter((id) => knownIds.has(id));
    if (found.length === 0) return;
    found.forEach(forgetNewSession);
    setLaunches((m) => new Map([...m].filter(([id]) => !knownIds.has(id))));
  }, [knownIds, launches]);

  // Projets, avec en tête les nouvelles conversations qui n'ont pas encore de fichier, et les
  // copies (« Dupliquer ») juste sous leur originale, titrées « (copie) » (voir src/duplicate.ts).
  // Un projet du scan inchangé, avec les mêmes conversations ajoutées, garde l'objet construit
  // au rendu précédent ; rien d'inchangé : la même Map (composants mémorisés).
  const built = useRef(new Map<ProjectInfo, ProjectInfo>());
  const projectsRef = useRef(new Map<string, ProjectInfo>());
  const projects = useMemo(() => {
    const added = new Map<string, SessionInfo[]>();
    for (const { session: s } of launches.values()) {
      if (!knownIds.has(s.id)) added.set(s.projectKey, [s, ...(added.get(s.projectKey) ?? [])]);
    }
    const prevBuilt = built.current;
    built.current = new Map();
    const map = new Map<string, ProjectInfo>();
    for (const p of scan?.projects ?? []) {
      const extra = added.get(p.key);
      const sessions = arrangeCopies(extra ? [...extra, ...p.sessions] : p.sessions, copies, copyTitles.current);
      if (sessions === p.sessions) {
        map.set(p.key, p);
        continue;
      }
      const old = prevBuilt.get(p);
      const same = old && old.sessions.length === sessions.length && old.sessions.every((x, i) => x === sessions[i]);
      const out = same ? old : { ...p, sessions };
      built.current.set(p, out);
      map.set(p.key, out);
    }
    const prev = projectsRef.current;
    const unchanged = map.size === prev.size && [...map].every(([k, v]) => prev.get(k) === v);
    return unchanged ? prev : map;
  }, [scan, launches, knownIds, copies]);
  projectsRef.current = projects;

  /** Conversation et projet affiché qui la contient (null : archivée ou disparue). */
  const findSession = (id: string): { s: SessionInfo; p: ProjectInfo } | null => {
    for (const p of projects.values()) {
      const s = p.sessions.find((x) => x.id === id);
      if (s) return { s, p };
    }
    return null;
  };

  // Projets qui ont un chantier (`.scratch/` avec un lot) : icône dans la barre latérale, entrée
  // du menu du projet et de la palette. Relu quand la liste des dossiers de projet change ; rien
  // quand le module est désactivé.
  const boardEnabled = chantierEnabled(config);
  const [boardProjects, setBoardProjects] = useState<ReadonlySet<string>>(() => new Set());
  const projectDirs = JSON.stringify((scan?.projects ?? []).filter((p) => p.path && p.exists && !p.noProject).map((p) => [p.key, p.path]));
  useEffect(() => {
    const withPath: [string, string][] = JSON.parse(projectDirs);
    if (!boardEnabled || withPath.length === 0) {
      setBoardProjects((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    let alive = true;
    api
      .chantierProjects(withPath.map(([, path]) => path))
      .then((paths) => {
        if (!alive) return;
        const found = new Set(paths);
        const keys = new Set(withPath.filter(([, path]) => found.has(path)).map(([key]) => key));
        setBoardProjects((prev) => (prev.size === keys.size && [...keys].every((k) => prev.has(k)) ? prev : keys));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [projectDirs, boardEnabled]);

  // Vue affichée (voir `shownSelection`) ; rien : le projet le plus récemment actif.
  const hubIds = useMemo(() => new Set(config ? activeHubs(config).map((h) => h.id) : []), [config]);
  // Dernier projet courant : celui que montre l'écran Skills à son ouverture.
  const lastProjectKey = useRef<string | null>(null);
  const selection = shownSelection(view.selection, boardEnabled, hubIds, scheduledTasksEnabled(config));
  useEffect(() => {
    if (selection || !scan || !config) return;
    const first = [...scan.projects]
      .filter((p) => !p.isTemp && !config.projects[p.key]?.archived)
      .sort((a, b) => (b.lastActivity ?? "").localeCompare(a.lastActivity ?? ""))[0];
    if (first) dispatch({ type: "select", selection: { kind: "project", key: first.key } });
  }, [scan, config, selection]);

  // Fonctions stables passées à la barre latérale, à la vue projet et aux terminaux (mémorisés),
  // et aux abonnements créés une fois : elles appellent toujours la version du dernier rendu
  // (voir src/useStable.ts).
  const stable = useStable();

  // Fin de la boucle automatique d'une review : la fenêtre de diff s'ouvre. Review de la file du
  // Chantier : pas de fenêtre ; approuvée, son reviewer (déjà arrêté par la boucle) perd son onglet.
  useEffect(() => {
    const closeReviewerTab = stable.get<(reviewerId: string) => void>("closeReviewerTab");
    return onLoopFinished((authorId, reason, review) => {
      if (opensDiffWindow(review)) return void openReviewWindow(authorId).catch(showError);
      if (reason === "approved" && review) closeReviewerTab(review.reviewerId);
    });
  }, [stable]);
  // Boucles d'une session précédente, et « Repasser par le reviewer » demandé depuis une
  // fenêtre de diff (la boucle tourne dans la fenêtre principale, qui verrouille la saisie).
  useEffect(() => {
    void recoverOrphanLoops();
    const off = listen<string>(EVT_REVIEW_RESUME, (e) => void resumeReview(e.payload).catch(showError));
    return () => void off.then((f) => f());
  }, []);
  // Passage de la conversation demandé depuis la fenêtre des Changements.
  useEffect(() => {
    const show = stable.get<(p: Passage) => void>("showPassage");
    return onShowPassage((p) => show(p));
  }, [stable]);
  // Commentaires des Changements : envoyés d'ici, pour survivre à la fermeture de leur fenêtre.
  useEffect(startThreadSender, []);
  // Review approuvée (poussée ou soumise) : archivage du reviewer.
  useEffect(() => {
    const archiveReviewer = stable.get<(reviewerId: string) => Promise<void>>("archiveReviewer");
    const off = listen<{ authorId: string; reviewerId: string }>(EVT_REVIEW_APPROVED, (e) =>
      void archiveReviewer(e.payload.reviewerId)?.catch(showError),
    );
    return () => void off.then((f) => f());
  }, [stable]);

  // Notifications système (voir src/notify.ts) : le contexte est relu à chaque changement d'état.
  // À garder avant le suivi des tâches planifiées (`startRunner`) : abonné après lui, il
  // signalerait une seconde fois l'échec d'une exécution.
  useEffect(() => {
    const target = stable.get<() => NotifyTarget>("notifyTarget");
    return startNotifications(() => target() ?? null);
  }, [stable]);

  // Files de tickets du Chantier (voir src/modules/chantier/queueRunner.ts) : suivies au niveau
  // de l'app, vue Chantier ouverte ou non. `useQueues` fait redessiner l'app quand une file
  // change (la conversation du ticket en cours n'est jamais mise en veille).
  useQueues();
  useEffect(() => {
    const launch = stable.get<QueueHost["launch"]>("queue.launch");
    return startQueueRunner({
      config: getConfig,
      projectPath: (key) => projectsRef.current.get(key)?.path ?? null,
      projectName: (key) => {
        const p = projectsRef.current.get(key);
        const cfg = getConfig();
        return p && cfg ? projectName(p, cfg) : key;
      },
      launch: (key, path, prompt, started) => launch(key, path, prompt, started) ?? Promise.resolve(t("pendingPrompts.error.notStarted")),
      applyConfig: setConfig,
    });
  }, [stable]);

  // Tâches planifiées (voir src/modules/scheduledTasks/runner.ts) : même suivi au niveau de l'app.
  // Démarré une fois les projets connus : une échéance manquée ou une exécution qui attendait son
  // tour peut partir aussitôt.
  useScheduledTasks();
  const ready = !!config && !!scan;
  useEffect(() => {
    if (!ready) return;
    const launch = stable.get<RunHost["launch"]>("runs.launch");
    const close = stable.get<RunHost["close"]>("runs.close");
    const openConversations = stable.get<RunHost["openConversations"]>("runs.openConversations");
    return startRunner({
      enabled: () => scheduledTasksEnabled(getConfig()),
      config: getConfig,
      projectName: (key) => pathLabel(key, projectsRef.current.get(key)?.path, getConfig()),
      projectPath: (key) => projectsRef.current.get(key)?.path ?? null,
      noProject: () => {
        const p = [...projectsRef.current.values()].find((x) => x.noProject);
        return p?.path ? { key: p.key, path: p.path } : null;
      },
      launch: (...args) => launch(...args) ?? Promise.resolve(t("pendingPrompts.error.notStarted")),
      close,
      openConversations: () => openConversations() ?? [],
    });
  }, [stable, ready]);
  // Module réactivé : les exécutions qui attendaient leur tour repartent, sans rattraper les
  // échéances passées. La désactivation est signalée aussi, pour que la réactivation soit vue.
  const tasksOn = ready && scheduledTasksEnabled(config);
  useEffect(() => {
    if (ready) void checkDue();
  }, [ready, tasksOn]);

  /** Actions des conversations ouvertes (terminaux), un seul objet stable. */
  const host = useMemo<ConversationHost>(() => {
    const get = stable.get;
    return {
      close: get("host.close"),
      started: get("host.started"),
      dismissSuggestion: get("host.dismissSuggestion"),
      suggestionActions: { [ACTION_HUB]: { run: get("host.acceptHub") } },
      handoff: get("host.handoff"),
      checkSkill: get("host.checkSkill"),
      openConversation: get("host.openConversation"),
      typing: get("host.typing"),
      review: async (term, agent) => get<ConversationHost["review"]>("host.review")(term, agent),
      manageReviewers: get("host.manageReviewers"),
      openChecksSettings: get("host.openChecksSettings"),
      autoFix: get("host.autoFix"),
      activateChecks: get("host.activateChecks"),
      answerDrifts: get("host.answerDrifts"),
      askChecks: get("host.askChecks"),
      openTurn: get("host.openTurn"),
      openReview: get("host.openReview"),
      openReviewer: get("host.openReviewer"),
      addPrompt: get("host.addPrompt"),
      openBoard: get("host.openBoard"),
      muteCacheAlert: get("host.muteCacheAlert"),
    };
  }, [stable]);

  if (!config || !scan) {
    return <div className="loading-screen">{t("app.loading")}</div>;
  }

  const selectedProject = selection?.kind === "project" ? projects.get(selection.key) : undefined;
  const boardProject = selection?.kind === "chantier" ? projects.get(selection.key) : undefined;

  /** Où est la conversation d'un onglet, pour que la sélection la suive (voir src/view.ts). */
  const ownerOf = (id: string): TabOwner | null => {
    const key = findSession(id)?.p.key;
    return key ? { projectKey: key, hubIds: config.hubs.filter((h) => h.members.some((m) => m.conversationId === id)).map((h) => h.id) } : null;
  };
  /** Affiche un onglet (null : la vue sélectionnée, « Projets »). */
  const showTab = (id: string | null, owner = ownerOf(id ?? activeTerminal ?? "")) => dispatch({ type: "tab", id, owner });
  /** Affiche une vue de la zone principale (projet, hub, archives, usage, Chantier). */
  const selectView = (selection: Selection) => dispatch({ type: "show", selection });

  const setProjectPref = (key: string, patch: Partial<Config["projects"][string]>) =>
    updateConfig((c) => ({ ...c, projects: { ...c.projects, [key]: { ...c.projects[key], ...patch } } }));

  /** Place un projet dans une catégorie (null = Non classés). */
  const moveProject = (key: string, categoryId: string | null) =>
    updateConfig((c) => ({
      ...c,
      categories: c.categories.map((cat) => {
        const keys = cat.projectKeys.filter((k) => k !== key);
        return { ...cat, projectKeys: cat.id === categoryId ? [...keys, key] : keys };
      }),
    }));

  const deleteCategory = async (cat: Category) => {
    const ok = await confirmWarning(t("app.category.deleteConfirm", { name: cat.name, count: cat.projectKeys.length }), t("app.category.deleteTitle"), t("common.delete"));
    if (ok) updateConfig((c) => ({ ...c, categories: c.categories.filter((x) => x.id !== cat.id) }));
  };

  /** Retire un projet sans conversation de la liste (le dossier n'est pas touché). */
  const forgetProject = (p: ProjectInfo) => {
    updateConfig((c) => {
      const projectsPrefs = { ...c.projects };
      delete projectsPrefs[p.key];
      return {
        ...c,
        projects: projectsPrefs,
        categories: c.categories.map((cat) => ({ ...cat, projectKeys: cat.projectKeys.filter((k) => k !== p.key) })),
      };
    }).then(refresh);
    // Module désactivé ou non : ses données restent, le projet n'y est plus.
    updateScheduledTasks((tasks) => withoutProject(tasks, p.key)).catch(showError);
    dispatch({ type: "deselectProject", key: p.key });
  };

  const launch = (path: string | null, sessionId?: string) => {
    if (!path) return;
    api
      .launchClaude(path, sessionId)
      .then(() => toast(sessionId ? t("app.launch.resume") : t("app.launch.new")))
      .catch(showError);
  };

  /**
   * Ouvre (ou affiche) la conversation dans un onglet du terminal intégré. Déjà ouverte
   * dans l'app : on bascule sur son onglet. Sinon, si son fichier vient d'être modifié par
   * un autre programme, on prévient qu'elle est peut-être ouverte ailleurs.
   */
  const openInTerminal = async (s: SessionInfo, projectPath: string | null) => {
    const cwd = s.cwd ?? projectPath;
    if (!cwd) return;
    // Rouverte pendant son analyse de fin : l'analyse est abandonnée, puis la conversation
    // est relancée normalement.
    if (isAnalysing(s.id)) {
      await cancelAnalysis(s.id);
      releasedAt.current.set(s.id, Date.now());
    }
    if (terminals.some((t) => t.sessionId === s.id)) {
      showTab(s.id);
      return;
    }
    if (opening.current.has(s.id)) return; // double clic : une seule vérification
    opening.current.add(s.id);
    try {
      await api.checkOpenElsewhere(s.projectKey, s.id, releasedAt.current.get(s.id) ?? null);
    } catch (e) {
      const msg = errorMessage(e);
      // Autre erreur (fichier introuvable…) : le terminal l'affichera au lancement.
      if (isUiError(e, ERR_ACTIVE)) {
        const ok = await confirmWarning(t("app.openElsewhere.confirm", { message: msg }), t("app.maybeActive.title"), t("app.maybeActive.continue"));
        if (!ok) {
          opening.current.delete(s.id);
          return;
        }
      }
    }
    opening.current.delete(s.id);
    setTerminals((ts) => (ts.some((t) => t.sessionId === s.id) ? ts : [...ts, { sessionId: s.id, cwd, title: s.title }]));
    showTab(s.id);
  };

  /**
   * Nouvelle conversation dans le terminal intégré : `claude --session-id <id>` dans le
   * dossier du projet, avec un identifiant choisi ici. Elle apparaît tout de suite dans la
   * liste (titre provisoire) et sera rangée dans `sectionId` (null = « Sans section »).
   * `opts.title` : titre provisoire ; `opts.inWorktree` : worktree existant dans lequel elle
   * tourne (`path` est alors son dossier) ; `opts.copyOf` : conversation dupliquée (copie
   * lancée avec `--fork-session`, rangée juste après elle) ; `opts.name` : nom donné à la
   * conversation (`claude --name`, par exemple un ticket du Chantier), aussi titre provisoire ;
   * `opts.ticket` : ticket du Chantier auquel la lier ; `opts.hubId` : hub où la ranger comme
   * exécutant ; `opts.rights` : droits de l'agent (tâche planifiée). Renvoie son identifiant.
   */
  const startNewConversation = (
    projectKey: string,
    path: string | null,
    sectionId: string | null,
    worktree?: string,
    opts?: { title?: string; inWorktree?: WorktreeInfo | null; copyOf?: SessionInfo; name?: string; background?: boolean; ticket?: string; hubId?: string; rights?: SessionRights },
  ): string | null => {
    if (!path) return null;
    const id = newId();
    const title = opts?.name || opts?.title || newConversationTitle();
    const now = new Date();
    const source = opts?.copyOf;
    prepareNewSession(id, { worktree, forkOf: source?.id, name: opts?.name, ...opts?.rights });
    if (source) setCopies((m) => new Map(m).set(id, { sourceId: source.id, sourceTitle: source.title, title }));
    // Dans un nouveau worktree (`worktree` défini, vide = nom choisi par Claude Code) :
    // badge « worktree » tout de suite ; le vrai chemin arrive avec le fichier (ticket 08).
    const wtName = worktree?.trim();
    const session: SessionInfo = {
      id,
      projectKey,
      cwd: path,
      title,
      titleSource: "none",
      firstPrompt: source?.firstPrompt ?? null,
      // Une copie reprend les dates de l'originale : la liste (triée par date) la garde juste dessous.
      createdAt: source?.createdAt ?? now.toISOString(),
      updatedAt: source?.updatedAt ?? now.toISOString(),
      messageCount: 0,
      fileSize: 0,
      modifiedMs: now.getTime(),
      skippedLines: 0,
      provisional: true,
      worktree:
        worktree === undefined
          ? (opts?.inWorktree ?? null)
          : {
              name: wtName || t("app.worktreeAutoName"),
              path: worktreePath(path, wtName),
              exists: true,
            },
    };
    const place = source || sectionId || opts?.ticket ? { sectionId, after: source?.id, ticket: opts?.ticket } : null;
    setLaunches((m) => new Map(m).set(id, { session, place, hubId: opts?.hubId }));
    setTerminals((ts) => [...ts, { sessionId: id, cwd: path, title, isNew: true }]);
    // En arrière-plan (ticket lancé par la file du Chantier, tâche planifiée) : l'onglet s'ouvre sans prendre le focus.
    if (!opts?.background) showTab(id, { projectKey, hubIds: opts?.hubId ? [opts.hubId] : [] });
    return id;
  };

  /**
   * Nouvelle conversation demandée par l'utilisateur (barre latérale, vue du projet, nouveau
   * projet). Règle « worktree » des suggestions : si deux conversations ou plus tournent déjà
   * dans le dossier du projet (hors worktree) et que c'est un dépôt git, une fenêtre propose
   * de la démarrer dans un worktree. Pas de fenêtre si l'utilisateur a déjà choisi un nouveau
   * worktree, si la règle est coupée ou si le projet a « Ne plus demander ». Le hand off
   * appelle directement `startNewConversation` : sa suite remplace la parente.
   */
  const newConversation = async (projectKey: string, path: string | null, sectionId: string | null, worktree?: string, prompt?: PendingPrompt) => {
    if (!path) {
      if (prompt) setPromptRun(prompt.id, { status: "error", error: t("pendingPrompts.error.noFolder") });
      return;
    }
    if (worktree === undefined && config && isRuleEnabled(config, RULE_WORKTREE) && !config.projects[projectKey]?.noWorktreeOffer) {
      const open = terminals.map((t) => ({
        cwd: t.cwd,
        inWorktree: !!findSession(t.sessionId)?.s.worktree,
        running: isTerminalRunning(t.sessionId),
      }));
      const count = await api.worktreeOffer(path, open).catch(() => null);
      if (count !== null) {
        setDialog({ kind: "worktreeOffer", projectKey, path, sectionId, count, prompt });
        return;
      }
    }
    startAndSend(projectKey, path, sectionId, worktree, prompt);
  };

  /** Seule une conversation qui a un fichier peut être dupliquée. */
  const canDuplicate = (sessionId: string) => {
    const found = findSession(sessionId);
    return !!found && !found.s.provisional;
  };
  /**
   * « Dupliquer » (menu d'une conversation, d'un onglet, palette) : nouvel onglet avec
   * `claude --resume <id> --fork-session --session-id <copie>` en mode interactif (ADR 0001),
   * dans le dossier de l'originale (son worktree le cas échéant). La copie est rangée dans la
   * section de l'originale, juste sous elle, titrée « <titre> (copie) » (voir src/duplicate.ts).
   */
  const duplicateConversation = (sessionId: string) => {
    const found = findSession(sessionId);
    if (!found || found.s.provisional) return; // pas encore de fichier : rien à copier
    const { s, p } = found;
    const cwd = terminals.find((x) => x.sessionId === sessionId)?.cwd ?? s.cwd ?? p.path;
    startNewConversation(p.key, cwd, null, undefined, { title: t("conversation.duplicate.title", { title: s.title }), inWorktree: s.worktree, copyOf: s });
  };

  /**
   * Démarre la conversation et, pour un futur prompt, lui envoie son texte (voir plus bas).
   * Prompt venu d'un ticket du Chantier : la conversation sera liée au ticket une fois `claude` démarré.
   */
  const startAndSend = (projectKey: string, path: string, sectionId: string | null, worktree: string | undefined, prompt?: PendingPrompt) => {
    const id = startNewConversation(projectKey, path, sectionId, worktree, { name: prompt?.name || undefined, ticket: prompt?.chantier?.ticket });
    if (!prompt) return;
    // Un nouveau worktree est toujours en git : rien à préparer.
    if (id) (worktree === undefined ? prepareTicket(id, projectKey, path, prompt) : Promise.resolve()).then(() => sendPendingPrompt(id, projectKey, prompt));
    else setPromptRun(prompt.id, { status: "error", error: t("pendingPrompts.error.noFolder") });
  };

  /**
   * Lance un futur prompt : même parcours que « Nouvelle conversation » (fenêtre de
   * worktree comprise), puis le texte est tapé quand Claude est prêt. Le prompt n'est retiré de
   * la liste qu'une fois envoyé ; sinon il reste, avec l'erreur. Conversation hors section, sauf
   * pour un prompt venu d'un ticket du Chantier : rangée dans la section du lot (créée au besoin,
   * voir `lotSection`). Un ticket lancé directement passe par ici avec un prompt hors liste ;
   * `worktree` : « Lancer dans un worktree » (pas de fenêtre de worktree alors).
   */
  const launchPendingPrompt = (projectKey: string, path: string | null, prompt: PendingPrompt, worktree?: string) => {
    if (promptRuns[prompt.id]?.status === "launching") return;
    setPromptRun(prompt.id, { status: "launching" });
    let sectionId: string | null = null;
    if (prompt.chantier && path) {
      const placed = lotSection(config, projectKey, prompt.chantier.lot, prompt.chantier.lotTitle);
      if (placed.config !== config) updateConfig(() => placed.config);
      sectionId = placed.sectionId;
    }
    newConversation(projectKey, path, sectionId, worktree, prompt);
  };

  /**
   * Avant le premier message d'un ticket du Chantier, en Perforce : changelist partagée de son lot
   * et photo de départ (ADR 0012). Un échec n'empêche pas le lancement.
   */
  const prepareTicket = async (sessionId: string, projectKey: string, path: string, { chantier }: PendingPrompt) => {
    if (!chantier) return;
    const previous = ticketConversations(getConfig(), projectKey, chantier.ticket).filter((x) => x !== sessionId).pop() ?? null;
    await api.vcsPrepareTicket(path, sessionId, chantier.lot, chantier.lotTitle, previous).catch((e) => console.warn("[ClaudeManager] Préparation du ticket en Perforce :", e));
  };

  /**
   * Ticket lancé par une file du Chantier : comme « Lancer » (nom, section du lot, lien
   * ticket ↔ conversation), mais sans fenêtre de worktree (la file tourne sans surveillance)
   * et sans passer par les futurs prompts. Renvoie null une fois le premier message envoyé,
   * sinon le texte de l'erreur.
   */
  const launchQueuedTicket = async (projectKey: string, path: string, prompt: PendingPrompt, started: (sessionId: string) => void): Promise<string | null> => {
    let sectionId: string | null = null;
    const { chantier } = prompt;
    if (chantier && getConfig()) {
      // La section est créée si besoin ; relue ensuite dans la config, qui la retient pour ce lot.
      updateConfig((c) => lotSection(c, projectKey, chantier.lot, chantier.lotTitle).config);
      sectionId = lotSection(getConfig()!, projectKey, chantier.lot, chantier.lotTitle).sectionId;
    }
    const id = startNewConversation(projectKey, path, sectionId, undefined, { name: prompt.name || undefined, background: true, ticket: chantier?.ticket });
    if (!id) return t("pendingPrompts.error.noFolder");
    started(id);
    await prepareTicket(id, projectKey, path, prompt);
    return (await sendWhenReady(id, prompt.text)) ? null : t("pendingPrompts.error.notStarted");
  };
  stable.fn("queue.launch", launchQueuedTicket);

  /** Exécution d'une tâche planifiée : conversation rangée dans son projet (ou hors projet), sans afficher son onglet. */
  stable.fn("runs.launch", async (projectKey: string, path: string, prompt: string, { name, inWorktree, ...rights }: NewSessionOptions & { inWorktree?: WorktreeInfo }, started: (sessionId: string) => void): Promise<string | null> => {
    const id = startNewConversation(projectKey, path, null, undefined, { name, background: true, inWorktree, rights });
    if (!id) return t("pendingPrompts.error.noFolder");
    started(id);
    return (await sendWhenReady(id, prompt)) ? null : t("pendingPrompts.error.notStarted");
  });

  const sendPendingPrompt = async (sessionId: string, projectKey: string, prompt: PendingPrompt) => {
    if (await sendWhenReady(sessionId, prompt.text)) {
      setPromptRun(prompt.id, null);
      updateConfig((c) => removePendingPrompt(c, projectKey, prompt.id));
    } else {
      setPromptRun(prompt.id, { status: "error", error: t("pendingPrompts.error.notStarted") });
    }
  };

  /**
   * `claude` a démarré : une nouvelle conversation est rangée dans sa section, et liée à son
   * ticket si elle vient du Chantier. Fait après le lancement, pour que le backend garde sa
   * place (terminal ouvert) même sans fichier.
   */
  const terminalStarted = (term: OpenTerminal) => {
    const launch = launches.get(term.sessionId);
    if (!launch || (!launch.place && !launch.hubId)) return;
    const id = term.sessionId;
    const { place, hubId, session } = launch;
    setLaunches((m) => (m.has(id) ? new Map(m).set(id, { session, place: null }) : m));
    // Nouvel exécutant : rangé dans son hub une fois son terminal ouvert (sans fichier, il
    // serait sinon retiré du hub au scan suivant).
    if (hubId) api.hubSetMember(hubId, id, "executant").then(setConfig).catch(showError);
    if (!place) return;
    const { sectionId, after, ticket } = place;
    updateConfig((c) => {
      let next = c;
      if (after) next = putConversationAfter(next, session.projectKey, after, id);
      else if (sectionId) next = putConversationInSection(next, session.projectKey, sectionId, id);
      if (ticket) next = linkConversation(next, session.projectKey, ticket, id);
      return next;
    });
  };

  /** Nouvelle conversation fermée sans message (aucun fichier) : elle disparaît, de sa section aussi. */
  const dropIfEmpty = async (id: string) => {
    const fresh = await rescan().catch(() => null);
    if (!fresh) return;
    if (fresh.projects.some((p) => p.sessions.some((s) => s.id === id))) return;
    forgetNewSession(id);
    setLaunches((m) => {
      const next = new Map(m);
      next.delete(id);
      return next;
    });
    updateConfig((c) => unlinkConversation(putConversationInSection(c, "", null, id), id));
  };

  /**
   * Retire un onglet de la barre en figeant l'ordre affiché : regroupés, les groupes suivent leur
   * premier onglet dans la liste, et fermer cet onglet pourrait sinon les faire changer de place.
   */
  const dropTab = (sessionId: string) => {
    const order = removeTab(tabs, (t) => t.sessionId === sessionId).map((t) => t.sessionId);
    setTerminals((ts) => sortBySessionOrder(ts.filter((x) => x.sessionId !== sessionId), order));
  };

  const closeTerminal = async (tab: OpenTerminal) => {
    // On ne prévient que si fermer interromprait quelque chose : l'agent travaille, ou une
    // action attend ta permission. Une conversation qui attend simplement ton message se ferme
    // sans question : elle reste enregistrée et se reprend plus tard.
    const warning = isTerminalRunning(tab.sessionId) ? interruptionWarning(getActivity(tab.sessionId)) : null;
    if (warning) {
      const ok = await confirmWarning(t("app.closeConversation.confirm", { warning, title: tab.title }), t("app.closeConversation.title"), t("common.close"));
      if (!ok) return;
    }
    await closeTab(tab);
  };
  /** Ferme l'onglet et son terminal, sans confirmation. */
  const closeTab = async (tab: OpenTerminal) => {
    await killTerminal(tab.sessionId).catch(() => {});
    releasedAt.current.set(tab.sessionId, Date.now());
    dropTab(tab.sessionId);
    dispatch({ type: "tabClosed", id: tab.sessionId });
    if (tab.isNew) await dropIfEmpty(tab.sessionId);
  };
  stable.fn("runs.close", (sessionId: string) => {
    const tab = terminals.find((x) => x.sessionId === sessionId);
    if (tab) void closeTab(tab);
    else void killTerminal(sessionId).catch(() => {});
  });

  /**
   * Terminer (`/kill-and-check-skill`, module Skills) : l'onglet se ferme et l'analyse de fin de
   * conversation tourne dans son terminal, caché, avant de l'arrêter. Refusé pendant un tour de
   * l'agent : la question ne doit pas tomber au milieu.
   */
  const finishTerminal = (tab: OpenTerminal) => {
    if (!isTerminalRunning(tab.sessionId)) {
      closeTerminal(tab);
      return;
    }
    const blocked = handoffBlocker(tab.sessionId, getActivity(tab.sessionId), null);
    if (blocked) {
      toast(blocked, true);
      return;
    }
    dropTab(tab.sessionId);
    dispatch({ type: "tabClosed", id: tab.sessionId });
    runAnalysis(tab.sessionId, tab.cwd).then(() => releasedAt.current.set(tab.sessionId, Date.now()));
  };

  /** Couleur d'un projet pour le liseré de ses onglets : la sienne, sinon celle de sa catégorie. */
  const projectColor = (key: string): string | null =>
    config?.projects[key]?.color ?? config?.categories.find((c) => c.projectKeys.includes(key))?.color ?? null;
  /**
   * Onglets avec le titre à jour (le vrai titre remplace « Nouvelle conversation ») et, si le
   * réglage est activé, leur groupe : le hub (non archivé) de la conversation, sinon son projet
   * (couleur du projet, sinon de sa catégorie).
   */
  const tabs: TabInfo[] = terminals.map((t) => {
    const found = findSession(t.sessionId);
    const p = found?.p;
    const title = found?.s.title;
    const tab: TabInfo = title && title !== t.title ? { ...t, title } : t;
    if (!config?.groupTabs) return tab;
    const hub = config ? hubOf(config, t.sessionId)?.hub : undefined;
    if (hub && !hub.archived) return { ...tab, group: { key: `hub:${hub.id}`, kind: "hub", name: hub.name, color: hub.color } };
    if (p) return { ...tab, group: { key: `project:${p.key}`, kind: "project", name: projectName(p, config), color: projectColor(p.key) } };
    return { ...tab, group: { key: `cwd:${t.cwd}`, kind: "project", name: baseName(t.cwd), color: null } };
  });
  /** Glisser-déposer d'un groupe d'onglets : ses conversations passent à la place du groupe visé. */
  const moveTabGroup = (from: string, to: string) => {
    setTerminals((ts) => sortBySessionOrder(ts, moveGroup(tabs, from, to).map((t) => t.sessionId)));
  };
  /** Glisser-déposer d'un onglet seul (onglets non regroupés) : il prend la place de l'onglet visé. */
  const moveTab = (from: string, to: string) =>
    setTerminals((ts) => {
      const i = ts.findIndex((t) => t.sessionId === from);
      const j = ts.findIndex((t) => t.sessionId === to);
      if (i < 0 || j < 0) return ts;
      const next = [...ts];
      next.splice(j, 0, ...next.splice(i, 1));
      return next;
    });
  stable.fn("notifyTarget", (): NotifyTarget => ({
    config,
    activeTab: activeTerminal,
    titleOf: (id) => tabs.find((tb) => tb.sessionId === id)?.title ?? findSession(id)?.s.title ?? null,
    openTab: (id) => {
      if (terminals.some((tb) => tb.sessionId === id)) showTab(id);
    },
  }));

  /** Nom affiché d'un projet par sa clé (la clé elle-même si le projet n'est plus listé). */
  const projectLabel = (key: string): string => {
    const p = projects.get(key);
    return p ? projectName(p, config) : key;
  };

  /** « Exporter en Markdown… » : boîte d'enregistrement puis écriture par le backend (src/conversationExport.ts). */
  const exportMarkdown = async (sessionId: string, cwd: string | null, title: string) => {
    const found = findSession(sessionId);
    try {
      const path = await exportConversation({ sessionId, cwd, title, project: found ? projectName(found.p, config) : null });
      if (path) toast(t("conversation.export.done", { path }));
    } catch (e) {
      showError(e);
    }
  };


  const openChanges = (sessionId: string, cwd: string | null, title: string, turn: number | null = null) => {
    if (cwd) void openChangesWindow({ sessionId, cwd, title, turn }).catch(showError);
  };

  /**
   * Hand off de la conversation (clic sur le bouton) : résumé de passation demandé à la
   * parente, suite créée dans le même dossier avec ce résumé pour premier message, puis la
   * suite prend la section et la couleur de la parente, qui est archivée. Annulé ou réponse
   * vide : rien n'est créé ni archivé.
   */
  const startHandoff = async (sessionId: string) => {
    const found = findSession(sessionId);
    if (!found || isHandoffRunning(sessionId)) return;
    const blocked = handoffBlocker(sessionId, getActivity(sessionId), null);
    if (blocked) {
      toast(blocked, true);
      return;
    }
    const { s: parent, p } = found;
    const cwd = terminals.find((t) => t.sessionId === sessionId)?.cwd ?? parent.cwd ?? p.path;
    if (!cwd) return;
    const r = await requestSummary(sessionId, cwd, handoffPrompt(config), parent.title);
    if (r.kind === "cancelled") {
      toast(t("app.handoff.cancelled"));
      return;
    }
    if (r.kind === "failed") {
      toast(r.message, true);
      return;
    }
    try {
      // Même dossier (même worktree le cas échéant), même projet affiché.
      const successorId = startNewConversation(p.key, cwd, null, undefined, { title: t("app.handoff.successorTitle", { title: parent.title }), inWorktree: parent.worktree });
      if (!successorId) return;
      await api.vcsInheritChangelist(sessionId, successorId).catch(() => {});
      if (!(await sendWhenReady(successorId, r.summary.firstMessage))) {
        toast(t("app.handoff.notStarted"), true);
        return;
      }
      // La parente : terminal arrêté et onglet fermé (son fichier va être déplacé), puis archivée.
      await killTerminal(sessionId).catch(() => {});
      releasedAt.current.set(sessionId, Date.now());
      dropTab(sessionId);
      dispatch({ type: "tabClosed", id: sessionId, next: successorId });
      const done = await api.handoffFinish(parent.projectKey, sessionId, successorId);
      setConfig(done.config);
      if (done.archiveError) toast(t("app.handoff.archiveFailed", { title: parent.title, error: errorMessage(done.archiveError) }), true);
      else toast(t("app.handoff.done", { title: parent.title }));
      refresh();
    } catch (e) {
      showError(e);
    } finally {
      endHandoff(sessionId);
    }
  };

  /** Titre d'une conversation, dans un projet ou dans les archives. */
  const conversationTitle = (id: string): string | null =>
    findSession(id)?.s.title ?? config.archives.find((a) => a.sessionId === id)?.title ?? null;

  /** Parente et suite d'une conversation (liens « ← Suite de … » et « Suite : … → »). */
  const lineageOf = (id: string): HandoffLineage => {
    const link = (x: string | null) => (x ? { id: x, title: conversationTitle(x) ?? t("app.conversationNotFound") } : null);
    return { parent: link(parentOf(config, id)), successor: link(successorOf(config, id)) };
  };

  // Review de la file approuvée : l'onglet du reviewer (arrêté par la boucle) est retiré.
  const closeReviewerTab = stable.fn("closeReviewerTab", (reviewerId: string) => {
    dropTab(reviewerId);
    dispatch({ type: "tabClosed", id: reviewerId });
  });
  // Review approuvée : la conversation du reviewer est fermée et archivée (voir l'abonnement
  // plus haut, avant le premier rendu).
  stable.fn("archiveReviewer", async (reviewerId: string) => {
    await killTerminal(reviewerId).catch(() => {});
    closeReviewerTab(reviewerId);
    const found = findSession(reviewerId);
    if (found) setConfig(await api.archiveSession(found.s.projectKey, reviewerId, true));
    toast(t("review.approve.done"));
    refresh();
  });

  /**
   * Ouvre la conversation reviewer d'une review. Elle tourne déjà, sans affichage : son onglet
   * reprend ce terminal, même si son fichier n'est pas encore apparu dans la liste.
   */
  const openReviewer = (reviewerId: string, cwd: string) => {
    const found = findSession(reviewerId);
    if (found && !isTerminalRunning(reviewerId)) {
      void openInTerminal(found.s, found.p.path);
      return;
    }
    const review = reviewOfReviewer(knownReviews(), reviewerId);
    const title = found?.s.title ?? (review && reviewerTitle(review)) ?? t("review.thread.reviewer");
    setTerminals((ts) => (ts.some((x) => x.sessionId === reviewerId) ? ts : [...ts, { sessionId: reviewerId, cwd, title }]));
    showTab(reviewerId);
  };

  /**
   * `/pair-review [agent]` dans une conversation : lance la review de son travail (module
   * Review). Reviewer inconnu : rejetée avec une `InputError`, affichée sous la zone de saisie.
   */
  const runReview = async (term: OpenTerminal, agent: string | null) => {
    const found = findSession(term.sessionId);
    if (found?.p.noProject) throw new InputError(t("review.noProject"));
    if (isRunConversation(term.sessionId)) throw new InputError(t("scheduledTasks.run.busy"));
    const projectKey = found?.p.key ?? launches.get(term.sessionId)?.session.projectKey ?? "";
    try {
      setConfig(await startReview({ authorId: term.sessionId, cwd: term.cwd, projectKey, agent }));
      toast(t("review.started"));
    } catch (e) {
      if (isUiError(e, "review.unknownAgent") || isUiError(e, "review.unknownAgentNone")) throw new InputError(errorMessage(e));
      showError(e);
    }
  };

  /** Ouvre une conversation par son identifiant : son onglet, ou les archives où elle est rangée. */
  const openConversationById = (id: string) => {
    const archive = config.archives.find((a) => a.sessionId === id);
    if (archive) {
      dispatch({ type: "reveal", focus: { projectKey: archive.projectKey, sessionId: id, archived: true, line: null, uuid: null }, inTab: false, owner: null });
      return;
    }
    const found = findSession(id);
    if (found) openInTerminal(found.s, found.p.path);
    else toast(t("app.conversationMissing"), true);
  };

  /**
   * Exécute une action sur une session ; si le backend signale une session peut-être
   * encore ouverte, demande confirmation puis recommence en forçant.
   */
  const withActiveCheck = async (run: (force: boolean) => Promise<unknown>) => {
    try {
      await run(false);
      return true;
    } catch (e) {
      const msg = errorMessage(e);
      if (!isUiError(e, ERR_ACTIVE)) throw e;
      const ok = await confirmWarning(t("app.maybeActive.confirm", { message: msg }), t("app.maybeActive.title"), t("app.maybeActive.continue"));
      if (!ok) return false;
      await run(true);
      return true;
    }
  };

  const archiveSession = async (s: SessionInfo) => {
    try {
      const done = await withActiveCheck(async (force) => setConfig(await api.archiveSession(s.projectKey, s.id, force)));
      if (done) toast(t("app.conversation.archived", { title: s.title }));
    } catch (e) {
      showError(e);
    }
    refresh();
  };

  const trashSession = async (s: SessionInfo) => {
    const ok = await confirmWarning(t("app.conversation.trashConfirm", { title: s.title }), t("app.conversation.trashTitle"), t("app.moveToTrash"));
    if (!ok) return;
    try {
      const done = await withActiveCheck((force) => api.trashSession(s.projectKey, s.id, force));
      if (done) toast(t("app.conversation.trashed"));
    } catch (e) {
      showError(e);
    }
    refresh();
  };

  /**
   * Archive ou met à la Corbeille plusieurs conversations (sélection multiple d'un projet) :
   * une seule confirmation, un seul avertissement pour celles modifiées il y a moins de
   * 2 minutes (toutes continuées ou toutes ignorées), un seul message pour les échecs et
   * un seul rafraîchissement à la fin. `confirmed` : la confirmation a déjà été demandée
   * (archivage d'un projet). Renvoie `null` si l'utilisateur a annulé, sinon les
   * conversations traitées et le nombre de celles qui ne l'ont pas été (ignorées ou en échec).
   */
  const bulkSessionAction = async (
    list: SessionInfo[],
    kind: "archive" | "trash",
    confirmed = false,
  ): Promise<{ done: SessionInfo[]; remaining: number } | null> => {
    if (list.length === 0) return null;
    const trash = kind === "trash";
    const ok =
      confirmed ||
      (await confirmWarning(t(trash ? "app.bulk.trashConfirm" : "app.bulk.archiveConfirm", { count: list.length, titles: titleList(list) }), trash ? t("app.bulk.trashTitle") : t("app.bulk.archiveTitle"), trash ? t("app.moveToTrash") : t("common.archive")));
    if (!ok) return null;

    const run = async (s: SessionInfo, force: boolean) => {
      if (trash) await api.trashSession(s.projectKey, s.id, force);
      else setConfig(await api.archiveSession(s.projectKey, s.id, force));
    };
    const doneList: SessionInfo[] = [];
    const active: SessionInfo[] = [];
    const failed: string[] = [];
    const attempt = async (s: SessionInfo, force: boolean) => {
      try {
        await run(s, force);
        doneList.push(s);
      } catch (e) {
        const msg = errorMessage(e);
        if (!force && isUiError(e, ERR_ACTIVE)) active.push(s);
        else failed.push(t("app.bulk.failedItem", { title: s.title, message: msg }));
      }
    };
    for (const s of list) await attempt(s, false);

    let skipped = 0;
    if (active.length > 0) {
      const go = await confirmWarning(t("app.bulk.activeConfirm", { count: active.length, titles: titleList(active) }), t("app.bulk.activeTitle"), trash ? t("app.bulk.trashToo") : t("app.bulk.archiveToo"), t("app.bulk.ignore"));
      if (go) for (const s of active) await attempt(s, true);
      else skipped = active.length;
    }

    const done = doneList.length;
    if (done > 0) {
      toast(t(trash ? "app.bulk.trashed" : "app.bulk.archived", { count: done, skipped }));
    } else if (skipped) {
      toast(t(trash ? "app.bulk.noneTrashed" : "app.bulk.noneArchived", { skipped }));
    }
    if (failed.length > 0) {
      toast(t("app.bulk.failed", { count: failed.length, list: shortList(failed) }), true);
    }
    await refresh();
    return { done: doneList, remaining: skipped + failed.length };
  };

  /**
   * Archive un projet ou un hub : ses conversations partent dans les archives (une à une, avec
   * la confirmation habituelle), puis `mark` le masque de la barre latérale. S'il reste une
   * conversation (ignorée ou en échec), il n'est pas archivé. Renvoie `true` s'il l'est.
   */
  const archiveGroup = async (
    name: string,
    all: SessionInfo[],
    texts: GroupTexts,
    mark: (ids: string[]) => Promise<Config>,
  ) => {
    if (terminals.some((t) => all.some((s) => s.id === t.sessionId))) {
      toast(t(texts.closeTabsFirst, { name }), true);
      return false;
    }
    const sessions = all.filter((s) => !s.provisional);
    const n = sessions.length;
    const ok = await confirmWarning(t(texts.archiveConfirm, { name, count: n }), t(texts.archiveTitle), t(texts.archiveTitle));
    if (!ok) return false;
    let ids: string[] = [];
    if (n > 0) {
      const r = await bulkSessionAction(sessions, "archive", true);
      if (!r) return false;
      if (r.remaining > 0) {
        toast(t(texts.notArchived, { name, count: r.remaining }), true);
        return false;
      }
      ids = r.done.map((s) => s.id);
    }
    try {
      const archived = await mark(ids);
      // Un scan lu avant l'archivage montrerait encore ses conversations et le désarchiverait.
      invalidateScans();
      setConfig(archived);
      toast(t(texts.archived, { name }));
      return true;
    } catch (e) {
      showError(e);
      return false;
    }
  };

  /** Restaure un projet ou un hub archivé, en signalant les conversations restées archivées. */
  const restoreGroup = async (name: string, restoredText: MessageKey, run: () => Promise<RestoreResult>) => {
    try {
      const r = await run();
      setConfig(r.config);
      toast(t(restoredText, { name, count: r.restored }));
      if (r.errors.length > 0) toast(t("app.restore.errors", { count: r.errors.length, list: shortList(r.errors.map(errorMessage)) }), true);
    } catch (e) {
      showError(e);
    }
    await refresh();
  };

  /** Archive un projet (worktrees compris) ; il garde sa catégorie, sa couleur et ses sections. */
  const archiveProject = async (p: ProjectInfo) => {
    if (await archiveGroup(projectName(p, config), p.sessions, PROJECT_TEXTS, (ids) => api.markProjectArchived(p.key, ids))) {
      dispatch({ type: "deselectProject", key: p.key });
    }
  };

  const restoreProject = (key: string, name: string) => restoreGroup(name, "app.project.restored", () => api.restoreProject(key));

  const restoreArchive = async (a: ArchiveEntry) => {
    try {
      setConfig(await api.restoreArchive(a.sessionId));
      toast(t("app.conversation.restored", { title: a.title }));
    } catch (e) {
      showError(e);
    }
    refresh();
  };

  const trashArchive = async (a: ArchiveEntry) => {
    const ok = await confirmWarning(t("app.archive.trashConfirm", { title: a.title }), t("app.archive.trashTitle"), t("app.moveToTrash"));
    if (!ok) return;
    try {
      setConfig(await api.trashArchive(a.sessionId));
      toast(t("app.archive.trashed"));
    } catch (e) {
      showError(e);
    }
  };

  /** Modification des hubs par le backend (règles garanties côté Rust). */
  const hubCall = async (run: () => Promise<Config>) => {
    try {
      setConfig(await run());
    } catch (e) {
      showError(e);
    }
  };

  const createHub = async (name: string) => {
    try {
      setConfig((await api.hubCreate(name, null)).config);
      toast(t("app.hub.createdHint", { name }));
    } catch (e) {
      showError(e);
    }
  };

  /** « Ajouter à un hub… » validé : hub existant, ou nouveau hub créé d'abord. */
  const addToHub = async (sessionId: string, choice: HubChoice) => {
    try {
      let hubId: string;
      if ("newHubName" in choice) {
        const created = await api.hubCreate(choice.newHubName, null);
        setConfig(created.config);
        hubId = created.hubId;
      } else hubId = choice.hubId;
      setConfig(await api.hubSetMember(hubId, sessionId, choice.role));
    } catch (e) {
      showError(e);
    }
  };

  /** Conversation déposée sur un hub : exécutant s'il a un coordinateur, sinon pair. */
  const dropOnHub = (hubId: string, sessionId: string) => {
    const hub = config.hubs.find((h) => h.id === hubId);
    if (!hub || hub.members.some((m) => m.conversationId === sessionId)) return;
    hubCall(() => api.hubSetMember(hubId, sessionId, defaultRole(hub)));
  };

  /**
   * Archive un hub (voir `archiveGroup`). Les membres déjà archivés seuls restent dans les
   * archives à la restauration du hub.
   */
  const archiveHub = async (hub: Hub) => {
    const sessions = hub.members.flatMap((m) => {
      const found = findSession(m.conversationId);
      return found ? [found.s] : [];
    });
    await archiveGroup(hub.name, sessions, HUB_TEXTS, (ids) => api.hubMarkArchived(hub.id, ids));
  };

  const restoreHub = (hub: Hub) => restoreGroup(hub.name, "app.hub.restored", () => api.hubRestore(hub.id));

  const deleteHub = async (hub: Hub) => {
    const ok = await confirmWarning(t("app.hub.deleteConfirm", { name: hub.name }), t("app.hub.deleteTitle"), t("common.delete"));
    if (ok) hubCall(() => api.hubDelete(hub.id));
  };

  /**
   * Suggestion « hub » acceptée (deux conversations ont échangé) : si l'une est déjà dans un
   * hub, l'autre l'y rejoint (rôle par défaut du hub) ; sinon, fenêtre de création d'un hub où
   * l'expéditeur du premier message sera coordinateur et le destinataire exécutant.
   */
  const acceptHubSuggestion = async (s: Suggestion) => {
    const d = hubSuggestionData(s);
    if (!d.hubId) {
      setDialog({ kind: "hubFromExchange", from: d.from, to: d.to });
      return;
    }
    const hub = config.hubs.find((h) => h.id === d.hubId);
    if (!hub || !d.joiner) return;
    try {
      setConfig(await api.hubSetMember(hub.id, d.joiner, defaultRole(hub)));
      toast(t("app.hub.joined", { title: conversationTitle(d.joiner) ?? t("app.hub.theConversation"), hub: hub.name }));
    } catch (e) {
      showError(e);
    }
  };

  /** Nouveau hub pour deux conversations qui ont échangé : `from` coordinateur, `to` exécutant. */
  const createHubFromExchange = async (name: string, from: string, to: string) => {
    try {
      const created = await api.hubCreate(name, null);
      setConfig(created.config);
      await api.hubSetMember(created.hubId, from, "coordinateur");
      setConfig(await api.hubSetMember(created.hubId, to, "executant"));
      toast(t("app.hub.created", { name }));
    } catch (e) {
      showError(e);
    }
  };

  /** Projets proposés pour un exécutant : connus, non archivés, avec un dossier existant. */
  const executorProjects = () =>
    [...projects.values()]
      .filter((p) => p.path && p.exists && projectShown(p, config))
      .map((p) => ({ key: p.key, name: projectName(p, config), path: p.path! }))
      .sort((a, b) => a.name.localeCompare(b.name));

  /** Projet du coordinateur (celui où il est affiché, ou celui de son archive). */
  const projectOfConversation = (id: string): string | null =>
    findSession(id)?.p.key ?? config.archives.find((a) => a.sessionId === id)?.projectKey ?? null;

  /**
   * « + Exécutant » validé : nouvelle conversation dans le projet choisi (dans un nouveau
   * worktree si demandé, sans la fenêtre « troisième conversation » : le choix vient d'être
   * fait), rangée dans le hub comme exécutant une fois lancée, avec pour premier message la
   * tâche et la consigne de rendre compte au coordinateur (ADR 0002 : l'app tape ce texte
   * comme l'utilisateur l'aurait fait).
   */
  const startExecutor = async (hubId: string, r: ExecutorRequest) => {
    const hub = config.hubs.find((h) => h.id === hubId);
    const coordinator = hub ? coordinatorOf(hub) : null;
    const p = projects.get(r.projectKey);
    if (!hub || !coordinator || !p?.path) return;
    // Nom de messagerie relu au dernier moment : il change à chaque lancement du coordinateur.
    const messagingName = await messagesApi.messagingName(coordinator.conversationId).catch(() => null);
    const text = executorFirstMessage(r.task, hub.name, { messagingName, title: conversationTitle(coordinator.conversationId) ?? "coordinateur" });
    const firstLine = r.task.split(/\r?\n/)[0].trim();
    const title = firstLine.length > 60 ? firstLine.slice(0, 59) + "…" : firstLine;
    const id = startNewConversation(p.key, p.path, null, r.worktree ?? undefined, { title: title || newConversationTitle(), hubId: hub.id });
    if (!id) return;
    if (!(await sendWhenReady(id, text))) toast(t("app.hub.executorNotStarted"), true);
  };

  /** Ouvre la « Vue Hub » dans la zone principale, comme un projet. */
  const openHub = (hubId: string) => selectView({ kind: "hub", id: hubId });

  const hubActions: HubActions = stable.group("hub", {
    onOpenConversation: openConversationById,
    onOpenHub: openHub,
    onRename: (hub) => setDialog({ kind: "renameHub", hub }),
    onColor: (hub, color) => hubCall(() => api.hubUpdate(hub.id, hub.name, color)),
    onArchive: archiveHub,
    onDelete: deleteHub,
    onSetRole: (hub, id, role) => hubCall(() => api.hubSetMember(hub.id, id, role)),
    onRemoveMember: (hub, id) => hubCall(() => api.hubRemoveMember(hub.id, id)),
    onAddExecutor: (hub) => {
      const blocked = executorBlocker(hub);
      if (blocked) toast(blocked, true);
      else setDialog({ kind: "addExecutor", hubId: hub.id });
    },
  });

  /** Fenêtre « Skills proposés » : son ouverture compte comme une revue (le rappel disparaît). */
  const openSkills = () => {
    setDialog({ kind: "skills" });
    api.skillsMarkReviewed().catch(() => {}).finally(refreshSkills);
  };

  const normPath = (p: string) => p.replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
  const samePath = (a: string, b: string) => normPath(a) === normPath(b);
  const projectAt = (path: string) => [...projects.values()].find((p) => p.path && samePath(p.path, path));

  // Onglets (en veille compris) et terminaux sans onglet.
  stable.fn("runs.openConversations", () =>
    [...new Set([...terminals.map((x) => x.sessionId), ...getActivities().keys()])].map((sessionId) => {
      const cwd = terminals.find((x) => x.sessionId === sessionId)?.cwd;
      return { sessionId, project: findSession(sessionId)?.p.key ?? (cwd ? projectAt(cwd)?.key : undefined) ?? null };
    }),
  );

  /**
   * Créer : nouvelle conversation dans le projet visé (ou celui de la dernière demande pour un
   * skill de l'utilisateur), qui reçoit la demande de création du skill comme premier message.
   */
  const createSkill = async (proposal: SkillProposal, projectScope: boolean) => {
    const dir = (projectScope ? proposal.projectScope : null) ?? proposal.latestProject;
    const p = dir ? projectAt(dir) : undefined;
    if (!dir || !p?.path) {
      toast(t("skills.noProject", { path: dir ?? "?" }), true);
      return;
    }
    try {
      const text = await api.skillsCreationMessage(proposal.id, projectScope);
      if (!text) return;
      setDialog(null);
      const id = startNewConversation(p.key, p.path, null, undefined, { title: t("skills.conversationTitle", { name: proposal.name }) });
      if (!id) return;
      await api.skillsSetStatus(proposal.id, "created");
      refreshSkills();
      if (await sendWhenReady(id, text)) toast(t("skills.created", { name: proposal.name }));
    } catch (e) {
      toast(t("skills.createFailed", { error: errorMessage(e) }), true);
    }
  };

  /**
   * Secours « Demander à Claude » : après confirmation (jetons), une conversation cherche les
   * vérifications du projet ; ce qu'elle trouve y est proposé (voir searchChecks).
   */
  const askChecks = async (projectKey: string) => {
    const p = projects.get(projectKey);
    if (!p?.path) return;
    if (checkSearches.current.has(projectKey)) {
      toast(t("checks.ask.running"));
      return;
    }
    if (!(await confirmWarning(t("checks.ask.confirm", { project: projectName(p, config) }), t("checks.ask.title"), t("checks.ask.ok")))) return;
    // Second clic pendant la confirmation.
    if (checkSearches.current.has(projectKey)) return;
    setDialog(null);
    const id = startNewConversation(p.key, p.path, null, undefined, { title: t("checks.ask.conversationTitle") });
    if (!id) return;
    checkSearches.current.add(projectKey);
    try {
      const r = await searchChecks(id, p.path);
      if (r.kind === "found") toast(t("checks.ask.found", { count: r.count }));
      else {
        toast(t(r.kind === "nothing" ? "checks.ask.nothing" : r.kind === "unreadable" ? "checks.ask.unreadable" : "checks.ask.failed"), true);
        // Saisie à la main.
        if (r.kind !== "failed") setDialog((d) => d ?? { kind: "settings", tab: "checks", project: projectKey });
      }
    } catch (e) {
      showError(e);
    } finally {
      checkSearches.current.delete(projectKey);
    }
  };

  const refuseSkill = (proposal: SkillProposal) => {
    api.skillsSetStatus(proposal.id, "refused").catch(showError).finally(refreshSkills);
  };

  /** Ouvre une conversation trouvée : son onglet s'il est ouvert, sinon son projet (ou les archives), avec la conversation repérée. */
  const openSearchResult = (s: SessionHits, hit: SearchHit | undefined) => {
    const archived = s.archived || !projects.has(s.projectKey);
    const inTab = !s.archived && terminals.some((t) => t.sessionId === s.sessionId);
    const focus = { projectKey: s.projectKey, sessionId: s.sessionId, archived, line: hit?.line ?? null, uuid: hit?.uuid ?? null };
    dispatch({ type: "reveal", focus, inTab, owner: inTab ? ownerOf(s.sessionId) : null });
  };

  /** Montre un passage d'une conversation, dont l'onglet s'ouvre au besoin. Archivée : sa place dans les archives. */
  stable.fn("showPassage", ({ sessionId, line, uuid }: Passage) => {
    const inTab = terminals.some((x) => x.sessionId === sessionId);
    const archive = config.archives.find((a) => a.sessionId === sessionId);
    const found = findSession(sessionId);
    const projectKey = archive?.projectKey ?? found?.p.key ?? launches.get(sessionId)?.session.projectKey;
    if (!projectKey) return toast(t("app.conversationMissing"), true);
    dispatch({ type: "reveal", focus: { projectKey, sessionId, archived: !!archive, line, uuid }, inTab, owner: inTab ? ownerOf(sessionId) : null });
    // L'onglet qui s'ouvre garde le passage à montrer.
    if (!inTab && !archive && found) void openInTerminal(found.s, found.p.path);
  });

  const openGlobalSearch = () => dispatch({ type: "openSearch" });
  const openSettings = () => setDialog({ kind: "settings" });

  /**
   * Commandes de la palette (Ctrl+K), construites à l'ouverture seulement : conversations
   * ouvertes, actions, autres conversations (les plus récentes d'abord), projets. Chacune
   * appelle une action existante.
   */
  const paletteCommands = (): Command[] => {
    const visible = [...projects.values()].filter((p) => projectShown(p, config));
    const noProject = visible.find((p) => p.noProject);
    const nameOf = new Map(visible.map((p) => [p.key, projectName(p, config)]));
    const conversation = (s: SessionInfo, p: ProjectInfo, open: boolean): Command => ({
      id: `conversation:${s.id}`,
      kind: "conversation",
      label: s.title,
      hint: [nameOf.get(p.key) ?? projectName(p, config), relativeDate(s.updatedAt)].filter(Boolean).join(" · "),
      badge: open ? t("app.palette.openBadge") : undefined,
      run: () => void openInTerminal(s, p.path),
    });
    const openIds = new Set(terminals.map((tb) => tb.sessionId));
    const opened = terminals.flatMap((tb) => {
      const found = findSession(tb.sessionId);
      return found ? [conversation(found.s, found.p, true)] : [];
    });
    const others = visible
      .flatMap((p) => p.sessions.filter((s) => !openIds.has(s.id)).map((s) => ({ s, p })))
      .sort((a, b) => (b.s.updatedAt ?? "").localeCompare(a.s.updatedAt ?? ""))
      .map(({ s, p }) => conversation(s, p, false));

    const action = (id: string, label: string, run: () => void, hint?: string): Command => ({ id: `action:${id}`, kind: "action", label, hint, run });
    const tab = activeTerminal !== null ? tabs.find((tb) => tb.sessionId === activeTerminal) : undefined;
    const actions: Command[] = [
      ...(currentProject?.path && !currentProject.noProject
        ? [action("new", t("app.palette.newConversation", { project: projectName(currentProject, config) }), () => void newConversation(currentProject.key, currentProject.path, null))]
        : []),
      ...(noProject ? [action("newNoProject", t("sidebar.noProject.new"), () => void newConversation(noProject.key, noProject.path, null))] : []),
      action("search", t("sidebar.footer.searchAll"), openGlobalSearch, t("app.palette.searchShortcut", { mod: modKey })),
      ...(tab
        ? [
            action("close", t("app.palette.closeTab", { title: tab.title }), () => void closeTerminal(tab)),
            action("export", t("app.palette.exportTab", { title: tab.title }), () => void exportMarkdown(tab.sessionId, tab.cwd, tab.title)),
            ...(paletteChanges ? [action("changes", t("changes.palette", { title: tab.title }), () => openChanges(tab.sessionId, tab.cwd, tab.title))] : []),
            ...(canDuplicate(tab.sessionId) ? [action("duplicate", t("app.palette.duplicateTab", { title: tab.title }), () => duplicateConversation(tab.sessionId))] : []),
          ]
        : []),
      action("settings", t("sidebar.header.settings"), openSettings),
      currentAccount()?.loggedIn
        ? action("logout", t("account.palette.logout"), () => void logout())
        : action("login", t("account.palette.login"), openLogin),
      action("archives", t("sidebar.header.archives"), () => selectView({ kind: "archives" })),
      action("usage", t("sidebar.footer.usage"), () => selectView({ kind: "usage" })),
      action("skillFiles", t("sidebar.footer.skills"), () => selectView({ kind: "skills" })),
      ...(scheduledTasksEnabled(config) ? [action("scheduledTasks", t("scheduledTasks.view.title"), () => selectView({ kind: "scheduledTasks" }))] : []),
      ...(skillsEnabled(config) ? [action("skills", t("skills.reminder"), openSkills)] : []),
      ...visible
        .filter((p) => boardProjects.has(p.key))
        .map((p) => action(`chantier:${p.key}`, t("chantier.entry.palette", { project: nameOf.get(p.key)! }), () => selectView({ kind: "chantier", key: p.key }))),
      action("addProject", t("sidebar.header.addProject"), () => setDialog({ kind: "newProject" })),
      action("update", t("app.update.check"), () => void checkForUpdates()),
    ];
    const projectCommands: Command[] = [...visible]
      .sort((a, b) => (b.lastActivity ?? "").localeCompare(a.lastActivity ?? ""))
      .map((p) => ({ id: `project:${p.key}`, kind: "project", label: nameOf.get(p.key)!, hint: p.path ?? undefined, run: () => selectView({ kind: "project", key: p.key }) }));
    return [...opened, ...actions, ...others, ...projectCommands];
  };

  // Projet courant de la barre latérale : celui de la conversation affichée, sinon le projet sélectionné.
  const activeProject =
    activeTerminal !== null ? findSession(activeTerminal)?.p : undefined;
  const currentProject = activeProject ?? selectedProject ?? boardProject;
  if (currentProject) lastProjectKey.current = currentProject.key;

  const shownHub = selection?.kind === "hub" ? (activeHubs(config).find((h) => h.id === selection.id) ?? null) : null;
  const conversationLinks = { titleOf: conversationTitle, open: openConversationById };

  // Actions des terminaux (voir `host`).
  stable.fn("host.close", closeTerminal);
  stable.fn("host.started", terminalStarted);
  stable.fn("host.dismissSuggestion", (s: Suggestion) => {
    dismissLocal(s.sessionId);
    updateConfig((c) => dismissSuggestion(c, s));
  });
  stable.fn("host.acceptHub", acceptHubSuggestion);
  stable.fn("host.handoff", startHandoff);
  stable.fn("host.checkSkill", finishTerminal);
  stable.fn("host.openConversation", openConversationById);
  stable.fn("host.typing", (id: string, cold: ColdInfo | null) => noteTyping(id, config, cold));
  stable.fn("host.review", runReview);
  stable.fn("host.manageReviewers", (term: OpenTerminal, create: boolean) =>
    setDialog({ kind: "settings", tab: "review", reviewers: { projectKey: (findSession(term.sessionId)?.p ?? projectAt(term.cwd))?.key ?? null, create } }),
  );
  stable.fn("host.openChecksSettings", (term: OpenTerminal) =>
    setDialog({ kind: "settings", tab: "checks", project: (findSession(term.sessionId)?.p ?? projectAt(term.cwd))?.key }),
  );
  stable.fn("host.autoFix", ({ sessionId, cwd }: OpenTerminal) => {
    if (isTaskConversation(sessionId)) return null;
    const found = findSession(sessionId);
    // Dossier de travail : celui du worktree quand il y en a un.
    const folderOf = (id: string) => {
      const s = findSession(id);
      return s?.s.worktree?.path ?? terminals.find((x) => x.sessionId === id)?.cwd ?? s?.s.cwd ?? s?.p.path ?? null;
    };
    const folder = found?.s.worktree?.path ?? cwd;
    const project = (found?.p ?? projectAt(cwd))?.key;
    const works = (id: string) => isAgentBusy(getActivity(id)) || awaitsBackground(getActivity(id)) || isAutoFixing(id);
    const others = new Set([...terminals.map((x) => x.sessionId), ...getActivities().keys()]);
    others.delete(sessionId);
    return {
      settings: autoFixSettings(project ? projectChecks(config, project) : { enabled: false, items: [] }),
      sharedFolder: [...others].some((id) => {
        const other = works(id) ? folderOf(id) : null;
        return !!other && samePath(other, folder);
      }),
    };
  });
  stable.fn("host.activateChecks", (projectKey: string, items: ProjectCheck[]) => updateConfig((c) => setProjectChecks(c, projectKey, { enabled: true, items })));
  stable.fn("host.answerDrifts", (sessionId: string, projectKey: string, drifts: CheckDrift[], accepted: ReadonlySet<string>) => {
    const p = projects.get(projectKey);
    // Nouvel essai d'une commande qui n'avait pas pu démarrer : le backend oublie l'échec.
    for (const { kind, before, after, key } of drifts)
      if (kind === "broken" && before && !after && accepted.has(key) && p?.path) api.checksRetain(p.path, before.command, before.dir).catch(showError);
    updateConfig((c) => answerDrifts(c, projectKey, drifts, accepted));
    api.checksAnswered(sessionId).catch(showError);
  });
  stable.fn("host.askChecks", (projectKey: string) => void askChecks(projectKey).catch(showError));
  stable.fn("host.openTurn", (term: OpenTerminal, turn: number) => openChanges(term.sessionId, term.cwd, term.title, turn));
  stable.fn("host.openReview", (id: string) => void openReviewWindow(id).catch(showError));
  stable.fn("host.openReviewer", openReviewer);
  stable.fn("host.addPrompt", (id: string) => {
    const found = findSession(id);
    if (found) setDialog({ kind: "addPendingPrompt", projectKey: found.p.key });
    else toast(t("pendingPrompts.noProject"), true);
  });
  stable.fn("host.openBoard", (id: string) => {
    const key = findSession(id)?.p.key;
    if (key) selectView({ kind: "chantier", key });
  });
  stable.fn("host.muteCacheAlert", (id: string) => updateConfig((c) => muteCacheAlert(c, id)));

  const defaultCategory = selectedProject ? config.categories.find((c) => c.projectKeys.includes(selectedProject.key))?.id ?? null : null;

  return (
    <ConversationLinksContext.Provider value={conversationLinks}>
    <ShowThinkingContext.Provider value={config.showThinking}>
    <div className="app">
      <Sidebar
        config={config}
        projects={projects}
        selection={selection}
        loading={loading}
        onSelect={stable.fn("sidebar.select", selectView)}
        searchActive={searchOpen}
        currentProject={currentProject}
        activeSessionId={activeTerminal}
        onConfigChange={updateConfig}
        onNewConversation={stable.fn("sidebar.new", (p: ProjectInfo, sectionId: string | null) => newConversation(p.key, p.path, sectionId))}
        onOpenConversation={stable.fn("sidebar.open", (s: SessionInfo, p: ProjectInfo) => openInTerminal(s, p.path))}
        onSearch={stable.fn("sidebar.search", openGlobalSearch)}
        onRefresh={refresh}
        onCategoriesChange={stable.fn("sidebar.categories", (categories: Category[]) => updateConfig((c) => ({ ...c, categories })))}
        onAddCategory={stable.fn("sidebar.addCategory", () => setDialog({ kind: "newCategory" }))}
        onRenameCategory={stable.fn("sidebar.renameCategory", (category: Category) => setDialog({ kind: "renameCategory", category }))}
        onDeleteCategory={stable.fn("sidebar.deleteCategory", deleteCategory)}
        onAddProject={stable.fn("sidebar.addProject", () => setDialog({ kind: "newProject" }))}
        onSettings={stable.fn("sidebar.settings", openSettings)}
        onSkills={skillsEnabled(config) ? stable.fn("openSkills", openSkills) : undefined}
        boardProjects={boardProjects}
        onAddHub={stable.fn("sidebar.addHub", () => setDialog({ kind: "newHub" }))}
        hubActions={hubActions}
        onDropOnHub={stable.fn("sidebar.dropOnHub", dropOnHub)}
        onExportConversation={stable.fn("sidebar.export", (s: SessionInfo, p: ProjectInfo) => exportMarkdown(s.id, s.cwd ?? p.path, s.title))}
        onOpenChanges={stable.fn("sidebar.changes", (s: SessionInfo, p: ProjectInfo) => openChanges(s.id, s.cwd ?? p.path, s.title))}
        onDuplicateConversation={stable.fn("sidebar.duplicate", (s: SessionInfo) => duplicateConversation(s.id))}
      />

      <div className="main-column">
      <TerminalTabBar terminals={tabs} home={shownHub ? "hub" : boardProject ? "chantier" : selection?.kind === "skills" || selection?.kind === "scheduledTasks" ? selection.kind : "project"} active={activeTerminal} onSelect={(id) => showTab(id)} onClose={closeTerminal} onExport={(tab) => exportMarkdown(tab.sessionId, tab.cwd, tab.title)} onDuplicate={(tab) => duplicateConversation(tab.sessionId)} canDuplicate={(tab) => canDuplicate(tab.sessionId)} onChanges={(tab) => openChanges(tab.sessionId, tab.cwd, tab.title)} onMoveGroup={moveTabGroup} onMoveTab={moveTab} isKeptAwake={(id) => keptAwake(config, id)} onToggleKeepAwake={(tab) => updateConfig((c) => setKeepAwake(c, tab.sessionId, !keptAwake(c, tab.sessionId)))} extra={skillsEnabled(config) && skillListing?.due ? <SkillsReminder onOpen={openSkills} /> : null} />
      <TerminalStack
        terminals={terminals}
        active={activeTerminal}
        focus={searchFocus}
        host={host}
        stateOf={(id) => ({
          lineage: lineageOf(id),
          sleepAfterMs: isQueueConversation(id) || isRunConversation(id) ? null : sleepDelayFor(config, id),
          cacheAlertPercent: cacheAlertThreshold(config, id),
          board: boardProjects.has(findSession(id)?.p.key ?? ""),
        })}
        review={reviewEnabled(config)}
        checkSkill={skillsEnabled(config)}
        permissionCards={config.permissionCards}
      />
      {activeTerminal !== null ? null : searchOpen ? (
        <GlobalSearch
          config={config}
          projects={projects}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          onOpen={openSearchResult}
          onClose={() => dispatch({ type: "closeSearch" })}
          onError={showError}
        />
      ) : shownHub ? (
        <HubView hub={shownHub} config={config} projects={projects} titleOf={conversationTitle} actions={hubActions} />
      ) : selection?.kind === "archives" ? (
        <ArchivesView
          config={config}
          onRestore={restoreArchive}
          onTrash={trashArchive}
          onRestoreProject={restoreProject}
          onRestoreHub={restoreHub}
          focus={searchFocus?.archived ? searchFocus : null}
          lineageOf={lineageOf}
          onOpenConversation={openConversationById}
        />
      ) : boardProject ? (
        <ChantierView
          project={boardProject}
          name={projectName(boardProject, config)}
          color={config.projects[boardProject.key]?.color}
          config={config}
          promptRuns={promptRuns}
          onLaunch={stable.fn("cv.launch", (prompt: PendingPrompt, worktree?: string) => launchPendingPrompt(boardProject.key, boardProject.path, prompt, worktree))}
          onQueue={stable.fn("cv.queue", (prompt: PendingPrompt) => {
            updateConfig((c) => addPendingPrompt(c, boardProject.key, prompt.text, { name: prompt.name, chantier: prompt.chantier }));
            toast(t("chantier.launch.queued"));
          })}
          onOpenConversation={openConversationById}
          titleOf={stable.fn("cv.titleOf", conversationTitle)}
          onBack={stable.fn("cv.back", () => selectView({ kind: "project", key: boardProject.key }))}
          onError={showError}
        />
      ) : selection?.kind === "usage" ? (
        <UsageView config={config} projects={projects} onOpenConversation={openConversationById} onError={showError} />
      ) : selection?.kind === "skills" ? (
        <SkillsView config={config} projects={projects} initialProject={lastProjectKey.current} onError={showError} />
      ) : selection?.kind === "scheduledTasks" ? (
        <ScheduledTasksView
          config={config}
          projects={projects}
          conversationExists={(id) => conversationTitle(id) !== null}
          onOpenConversation={openConversationById}
          onOpenChanges={(id, cwd, title) => openChanges(id, cwd, title)}
          onError={showError}
        />
      ) : selectedProject ? (
        <ProjectView
          project={selectedProject}
          config={config}
          terminal={scan.terminal}
          onLaunch={stable.fn("pv.launch", (id?: string, path?: string) => launch(path ?? selectedProject.path, id))}
          onNew={stable.fn("pv.new", (sectionId: string | null, worktree?: string) => newConversation(selectedProject.key, selectedProject.path, sectionId, worktree))}
          promptRuns={promptRuns}
          onLaunchPrompt={stable.fn("pv.launchPrompt", (prompt: PendingPrompt) => launchPendingPrompt(selectedProject.key, selectedProject.path, prompt))}
          onOpen={stable.fn("pv.open", (s: SessionInfo) => openInTerminal(s, selectedProject.path))}
          onArchive={stable.fn("pv.archive", archiveSession)}
          onTrash={stable.fn("pv.trash", trashSession)}
          onHandoff={stable.fn("pv.handoff", (s: SessionInfo) => startHandoff(s.id))}
          onAddToHub={stable.fn("pv.addToHub", (s: SessionInfo) => setDialog({ kind: "addToHub", session: s }))}
          onArchiveMany={stable.fn("pv.archiveMany", (list: SessionInfo[]) => bulkSessionAction(list, "archive").then((r) => r !== null))}
          onTrashMany={stable.fn("pv.trashMany", (list: SessionInfo[]) => bulkSessionAction(list, "trash").then((r) => r !== null))}
          onArchiveProject={stable.fn("pv.archiveProject", () => archiveProject(selectedProject))}
          onRename={stable.fn("pv.rename", () => setDialog({ kind: "renameProject", project: selectedProject }))}
          onColor={stable.fn("pv.color", (color: string | null) => setProjectPref(selectedProject.key, { color }))}
          onMove={stable.fn("pv.move", (cat: string | null) => moveProject(selectedProject.key, cat))}
          onForget={stable.fn("pv.forget", () => forgetProject(selectedProject))}
          onBoard={boardProjects.has(selectedProject.key) ? stable.fn("pv.board", () => selectView({ kind: "chantier", key: selectedProject.key })) : undefined}
          onError={showError}
          focus={searchFocus && !searchFocus.archived && searchFocus.projectKey === selectedProject.key ? searchFocus : null}
          onConfigChange={updateConfig}
        />
      ) : (
        <main className="main empty-main">{t("app.selectProject")}</main>
      )}
      </div>

      {dialog?.kind === "newCategory" && (
        <TextPrompt
          title={t("app.category.new")}
          label={t("common.name")}
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            updateConfig((c) => ({ ...c, categories: [...c.categories, { id: newId(), name, color: null, projectKeys: [] }] }));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "renameCategory" && (
        <TextPrompt
          title={t("app.category.rename")}
          label={t("common.name")}
          initial={dialog.category.name}
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            updateConfig((c) => ({ ...c, categories: c.categories.map((x) => (x.id === dialog.category.id ? { ...x, name } : x)) }));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "renameProject" && (
        <TextPrompt
          title={t("app.project.renameTitle")}
          label={t("app.project.renameLabel")}
          initial={projectName(dialog.project, config)}
          allowEmpty
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            setProjectPref(dialog.project.key, { displayName: name || null });
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "newProject" && (
        <NewProjectDialog
          categories={config.categories}
          defaultCategoryId={defaultCategory}
          onClose={() => setDialog(null)}
          onSubmit={async (r) => {
            setDialog(null);
            try {
              const key = await api.addProject(r.path, r.language);
              // add_project a enregistré le chemin côté backend : on repart de la config à jour.
              setConfig(await api.getConfig());
              await saveConfigChange((c) => ({
                ...c,
                projects: { ...c.projects, [key]: { ...c.projects[key], ...(r.displayName ? { displayName: r.displayName } : {}) } },
                categories: c.categories.map((cat) => {
                  const keys = cat.projectKeys.filter((k) => k !== key);
                  return { ...cat, projectKeys: cat.id === r.categoryId ? [...keys, key] : keys };
                }),
              }));
              await refresh();
              selectView({ kind: "project", key });
              if (r.startConversation) newConversation(key, r.path, null);
            } catch (e) {
              showError(e);
            }
          }}
        />
      )}

      {dialog?.kind === "addPendingPrompt" && (
        <PendingPromptDialog
          project={projectLabel(dialog.projectKey)}
          onClose={() => setDialog(null)}
          onSubmit={(text) => {
            updateConfig((c) => addPendingPrompt(c, dialog.projectKey, text));
            toast(t("pendingPrompts.added", { project: projectLabel(dialog.projectKey) }));
            setDialog(null);
          }}
        />
      )}
      {dialog?.kind === "worktreeOffer" && (
        <WorktreeOfferDialog
          count={dialog.count}
          validate={worktreeNameError}
          onClose={() => {
            if (dialog.prompt) setPromptRun(dialog.prompt.id, { status: "error", error: t("pendingPrompts.error.cancelled") });
            setDialog(null);
          }}
          onSubmit={(worktree, dontAskAgain) => {
            setDialog(null);
            if (dontAskAgain) setProjectPref(dialog.projectKey, { noWorktreeOffer: true });
            startAndSend(dialog.projectKey, dialog.path, dialog.sectionId, worktree ?? undefined, dialog.prompt);
          }}
        />
      )}
      {dialog?.kind === "newHub" && (
        <TextPrompt
          title={t("app.hub.new")}
          label={t("common.name")}
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            setDialog(null);
            createHub(name);
          }}
        />
      )}
      {dialog?.kind === "renameHub" && (
        <TextPrompt
          title={t("app.hub.rename")}
          label={t("common.name")}
          initial={dialog.hub.name}
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            setDialog(null);
            hubCall(() => api.hubUpdate(dialog.hub.id, name, dialog.hub.color));
          }}
        />
      )}
      {dialog?.kind === "addToHub" && (
        <HubDialog
          config={config}
          sessionId={dialog.session.id}
          title={dialog.session.title}
          titleOf={(id) => conversationTitle(id) ?? t("app.conversationNotFound")}
          onClose={() => setDialog(null)}
          onSubmit={(choice) => {
            setDialog(null);
            addToHub(dialog.session.id, choice);
          }}
          onRemove={(hub) => {
            setDialog(null);
            hubCall(() => api.hubRemoveMember(hub.id, dialog.session.id));
          }}
        />
      )}
      {dialog?.kind === "addExecutor" &&
        (() => {
          const hub = config.hubs.find((h) => h.id === dialog.hubId);
          const coordinator = hub ? coordinatorOf(hub) : null;
          if (!hub || !coordinator) return null;
          return (
            <ExecutorDialog
              hub={hub}
              projects={executorProjects()}
              defaultProjectKey={projectOfConversation(coordinator.conversationId)}
              coordinator={{ id: coordinator.conversationId, title: conversationTitle(coordinator.conversationId) ?? t("app.conversationNotFoundTitle") }}
              validateWorktree={worktreeNameError}
              onOpenCoordinator={() => openConversationById(coordinator.conversationId)}
              onClose={() => setDialog(null)}
              onSubmit={(r) => {
                setDialog(null);
                startExecutor(hub.id, r);
              }}
            />
          );
        })()}
      {dialog?.kind === "hubFromExchange" && (
        <TextPrompt
          title={t("app.hub.createTitle")}
          label={t("app.hub.createFromExchangeLabel", { from: conversationTitle(dialog.from) ?? "?", to: conversationTitle(dialog.to) ?? "?" })}
          initial={conversationTitle(dialog.from) ?? ""}
          onClose={() => setDialog(null)}
          onSubmit={(name) => {
            setDialog(null);
            createHubFromExchange(name, dialog.from, dialog.to);
          }}
        />
      )}
      {dialog?.kind === "skills" && skillListing && skillsEnabled(config) && (
        <SkillsDialog
          listing={skillListing}
          windowDays={skillSettings(config).windowDays}
          projectName={(path) => {
            const p = projectAt(path);
            return p ? projectName(p, config) : "";
          }}
          onCreate={createSkill}
          onRefuse={refuseSkill}
          onClose={() => setDialog(null)}
        />
      )}
      {paletteOpen && <CommandPalette commands={paletteCommands()} onClose={closePalette} />}
      {dialog?.kind === "settings" && <SettingsDialog config={config} initialTab={dialog.tab} reviewers={dialog.reviewers} project={dialog.project} projects={[...projects.values()].filter((p) => !p.noProject)} onChange={updateConfig} onAskChecks={(key) => void askChecks(key).catch(showError)} onClose={() => setDialog(null)} />}

      <LoginHost />
      <Toasts />
    </div>
    </ShowThinkingContext.Provider>
    </ConversationLinksContext.Provider>
  );
}

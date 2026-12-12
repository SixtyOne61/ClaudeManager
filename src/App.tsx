// Composant racine : charge les données, garde la configuration et relie les vues au backend.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { ask } from "@tauri-apps/plugin-dialog";
import { X } from "lucide-react";
import { ARCHIVE_PURGE_INTERVAL_MS, archiveTrashDays } from "./archivePurge";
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
  type SessionHits,
  type SkillListing,
  type SkillProposal,
  type WorktreeInfo,
} from "./api";
import { Sidebar, type Selection } from "./components/Sidebar";
import { ProjectView } from "./components/ProjectView";
import { ArchivesView } from "./components/ArchivesView";
import { UsageView } from "./components/UsageView";
import { GlobalSearch, type SearchFocus } from "./components/GlobalSearch";
import { NewProjectDialog, TextPrompt, WorktreeOfferDialog } from "./components/Dialogs";
import { modKey, newId, projectName, relativeDate, worktreePath } from "./util";
import { TerminalStack, TerminalTabBar, type OpenTerminal, type TabInfo } from "./components/TerminalTabs";
import { moveGroup, removeTab } from "./tabGroups";
import { HubView } from "./components/HubView";
import { PendingPromptDialog } from "./components/PendingPrompts";
import { ConversationLinksContext, messagesApi } from "./messages";
import { isTerminalRunning, killTerminal, ptyApi, startAsFork, startInNewWorktree, startWithName, worktreeNameError } from "./pty";
import { keptAwake, setKeepAwake, sleepDelayFor } from "./sleep";
import { putConversationAfter, putConversationInSection } from "./sections";
import { addPendingPrompt, removePendingPrompt, type PromptRun } from "./pendingPrompts";
import { getActivities, getActivity, interruptionWarning } from "./activity";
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
  type Suggestion,
} from "./suggestions";
import { SettingsDialog, type SettingsTab } from "./components/Settings";
import type { ReviewersFocus } from "./modules/review/ReviewSettings";
import { InputError, ShowThinkingContext } from "./components/ConversationView";
import { reviewEnabled } from "./modules/review/settings";
import { EVT_REVIEW_RESUME, knownReviews, onLoopFinished, opensDiffWindow, recoverOrphanLoops, resumeReview, reviewerTitle, reviewOfReviewer, startReview } from "./modules/review/loop";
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
import { linkConversation, unlinkConversation } from "./modules/chantier/links";
import { startQueueRunner, type QueueHost } from "./modules/chantier/queueRunner";
import { isQueueConversation, useQueues } from "./modules/chantier/queueStore";
import { SkillsDialog, SkillsReminder } from "./modules/skills/SkillProposals";
import { resolveLanguage, t, useLanguage } from "./i18n";
import { setScan, useScan } from "./scanStore";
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

/** Boîte de dialogue ouverte (une seule à la fois). */
type DialogState =
  | { kind: "newCategory" }
  | { kind: "renameCategory"; category: Category }
  | { kind: "renameProject"; project: ProjectInfo }
  | { kind: "newProject" }
  | { kind: "settings"; tab?: SettingsTab; reviewers?: ReviewersFocus }
  | { kind: "skills" }
  | { kind: "newHub" }
  | { kind: "renameHub"; hub: Hub }
  | { kind: "addToHub"; session: SessionInfo }
  | { kind: "addExecutor"; hubId: string }
  | { kind: "hubFromExchange"; from: string; to: string }
  | { kind: "addPendingPrompt"; projectKey: string }
  | { kind: "worktreeOffer"; projectKey: string; path: string; sectionId: string | null; count: number; prompt?: PendingPrompt }
  | null;

export default function App() {
  // Changement de langue : toute l'interface se redessine.
  useLanguage();
  // Projets et conversations : store à part (src/scanStore.ts), objets inchangés conservés.
  const scan = useScan();
  const [config, setConfig] = useState<Config | null>(null);
  const [selection, setSelection] = useState<Selection>(null);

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
  const [toasts, setToasts] = useState<{ id: number; text: string; error?: boolean }[]>([]);
  const toastId = useRef(0);
  // Recherche globale : vue ouverte, texte cherché (gardé au retour) et dernier résultat ouvert.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchFocus, setSearchFocus] = useState<SearchFocus | null>(null);

  // Ctrl+Maj+F (⌘+Maj+F sur Mac) ouvre la recherche globale.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setActiveTerminal(null);
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Palette de commandes (Ctrl+K, ⌘K sur Mac ; voir src/components/CommandPalette.tsx). Écoutée
  // à la capture, pour passer avant le terminal intégré. Pas d'ouverture par-dessus une boîte
  // de dialogue. Seule l'ouverture redessine l'app : la frappe reste dans la palette.
  const [paletteOpen, setPaletteOpen] = useState(false);
  const dialogOpen = useRef(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        e.stopPropagation();
        setPaletteOpen((open) => !open && !dialogOpen.current);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const closePalette = useCallback(() => setPaletteOpen(false), []);

  // Terminal intégré : conversations ouvertes (onglets) et onglet affiché (null = vue projet).
  const [terminals, setTerminals] = useState<OpenTerminal[]>([]);
  const [activeTerminal, setActiveTerminal] = useState<string | null>(null);
  // Nouvelles conversations lancées dans le terminal intégré dont le fichier n'existe pas
  // encore : affichées tout de suite dans leur projet, avec un titre provisoire.
  const [pending, setPending] = useState<SessionInfo[]>([]);
  /**
   * Section où ranger une nouvelle conversation, une fois `claude` démarré (`after` : copie,
   * juste après l'originale ; `ticket` : ticket du Chantier auquel la lier, voir links.ts).
   */
  const placeIn = useRef(new Map<string, { projectKey: string; sectionId: string | null; after?: string; ticket?: string }>());
  /** Copies faites par « Dupliquer » dans cette session de l'app (voir src/duplicate.ts). */
  const [copies, setCopies] = useState<ReadonlyMap<string, CopyInfo>>(() => new Map());
  const copyTitles = useRef<CopyTitleCache>(new Map());
  /** Hub où ranger un nouvel exécutant (« + Exécutant »), une fois `claude` démarré. */
  const joinHub = useRef(new Map<string, string>());
  /** Moment où l'app a fermé son propre terminal pour une conversation (voir ticket 09). */
  const releasedAt = useRef(new Map<string, number>());
  /** Conversations en cours d'ouverture (vérification « ouverte ailleurs » en attente). */
  const opening = useRef(new Set<string>());

  const toast = useCallback((text: string, error = false) => {
    const id = ++toastId.current;
    setToasts((t) => [...t, { id, text, error }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), error ? 8000 : 3500);
  }, []);
  const showError = useCallback((e: unknown) => toast(errorMessage(e), true), [toast]);

  /** Relit les projets et conversations (rapide grâce au cache du backend). */
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setScan(await api.scan());
    } catch (e) {
      showError(e);
    } finally {
      setLoading(false);
    }
  }, [showError]);

  // Chargement initial + rafraîchissement automatique quand Claude Code écrit une session.
  useEffect(() => {
    api.getConfig().then(setConfig).catch(showError);
    refresh();
    const unlisten = listen("sessions-changed", () => {
      api.scan().then(setScan).catch(() => {});
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, [refresh, showError]);

  /** Modifie la configuration : mise à jour immédiate de l'écran, puis enregistrement. */
  const updateConfig = useCallback(
    async (change: (c: Config) => Config) => {
      if (!config) return;
      const next = change(config);
      setConfig(next);
      try {
        setConfig(await api.saveConfig(next));
      } catch (e) {
        showError(e);
        api.getConfig().then(setConfig).catch(() => {});
      }
    },
    [config, showError],
  );
  // Pour les rappels asynchrones (terminal démarré, fermé) : toujours la configuration à jour.
  const updateConfigRef = useRef(updateConfig);
  updateConfigRef.current = updateConfig;
  // Pour le suivi des files du Chantier : toujours la configuration à jour.
  const configRef = useRef(config);
  configRef.current = config;

  /** Prompts en attente en cours de lancement ou échoués, par id (voir src/pendingPrompts.ts). */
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
  useEffect(() => {
    const unlisten = listen("pty-close-requested", async () => {
      // Comme pour un onglet : on ne demande que si quitter interromprait un agent au travail
      // ou une action en attente de permission.
      const busy = [...getActivities().values()].filter((a) => interruptionWarning(a)).length;
      if (busy === 0) {
        ptyApi.quit();
        return;
      }
      const ok = await ask(t("app.quit.busy", { count: busy }), {
        title: t("app.quit.title"),
        kind: "warning",
        okLabel: t("app.quit.ok"),
        cancelLabel: t("common.cancel"),
      });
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
  const skillWindow = config?.modules?.skills?.windowDays;
  const skillThreshold = config?.modules?.skills?.threshold;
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

  // Archives anciennes mises à la Corbeille (voir src/archivePurge.ts) : au démarrage, quand le
  // réglage change, puis toutes les heures. Une même erreur n'est signalée qu'une fois.
  const trashDays = archiveTrashDays(config);
  const purgeErrorsShown = useRef(new Set<string>());
  useEffect(() => {
    if (trashDays === null) return;
    const purge = async () => {
      try {
        const r = await api.purgeExpiredArchives(trashDays);
        if (r.config) setConfig(r.config);
        if (r.trashed > 0 || r.forgotten > 0) toast(t("app.archive.autoTrashed", { count: r.trashed, days: trashDays }));
        const fresh = r.errors.filter((e) => !purgeErrorsShown.current.has(e));
        fresh.forEach((e) => purgeErrorsShown.current.add(e));
        if (fresh.length > 0) toast(t("app.archive.autoTrashErrors", { count: fresh.length, list: shortList(fresh.map(errorMessage)) }), true);
      } catch (e) {
        showError(e);
      }
    };
    purge();
    const timer = setInterval(purge, ARCHIVE_PURGE_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [trashDays, toast, showError]);

  /** Identifiants des conversations qui ont un fichier. */
  const knownIds = useMemo(() => new Set((scan?.projects ?? []).flatMap((p) => p.sessions.map((s) => s.id))), [scan]);

  // Projets, avec en tête les nouvelles conversations qui n'ont pas encore de fichier. Mêmes
  // projets qu'avant (le scan garde les objets inchangés) : la même Map, pour les composants
  // mémorisés.
  const projectsRef = useRef(new Map<string, ProjectInfo>());
  // Les copies (« Dupliquer ») sont placées juste sous leur originale et titrées « (copie) »
  // (voir src/duplicate.ts).
  const projects = useMemo(() => {
    const map = new Map((scan?.projects ?? []).map((p) => [p.key, p]));
    const prev = projectsRef.current;
    const added = new Map<string, SessionInfo[]>();
    for (const s of pending) {
      if (!map.has(s.projectKey) || knownIds.has(s.id)) continue;
      added.set(s.projectKey, [...(added.get(s.projectKey) ?? []), s]);
    }
    for (const p of map.values()) {
      const extra = added.get(p.key);
      const sessions = arrangeCopies(extra ? [...extra.reverse(), ...p.sessions] : p.sessions, copies, copyTitles.current);
      if (sessions === p.sessions) continue;
      // Projet avec une nouvelle conversation ou une copie : l'objet construit au rendu précédent s'il est équivalent.
      const old = prev.get(p.key);
      const same = old && old.sessions.length === sessions.length && old.sessions.every((x, i) => x === sessions[i]) && old.key === p.key && old.path === p.path && old.exists === p.exists && old.isTemp === p.isTemp && old.lastActivity === p.lastActivity;
      map.set(p.key, same ? old : { ...p, sessions });
    }
    const unchanged = map.size === prev.size && [...map].every(([k, v]) => prev.get(k) === v);
    return unchanged ? prev : map;
  }, [scan, pending, knownIds, copies]);
  projectsRef.current = projects;

  // ---- Module Chantier ----------------------------------------------------------------------
  // Projets qui ont un chantier (`.scratch/` avec un lot) : icône dans la barre latérale, entrée
  // du menu du projet et de la palette. Relu à chaque scan ; rien quand le module est désactivé.
  const boardEnabled = chantierEnabled(config);
  const [boardProjects, setBoardProjects] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    const withPath = (scan?.projects ?? []).filter((p) => p.path && p.exists);
    if (!boardEnabled || withPath.length === 0) {
      setBoardProjects((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    let alive = true;
    api
      .chantierProjects(withPath.map((p) => p.path!))
      .then((paths) => {
        if (!alive) return;
        const found = new Set(paths);
        const keys = new Set(withPath.filter((p) => found.has(p.path!)).map((p) => p.key));
        setBoardProjects((prev) => (prev.size === keys.size && [...keys].every((k) => prev.has(k)) ? prev : keys));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [scan, boardEnabled]);
  // Module désactivé : la vue Chantier affichée laisse place au projet.
  useEffect(() => {
    if (!boardEnabled) setSelection((sel) => (sel?.kind === "chantier" ? { kind: "project", key: sel.key } : sel));
  }, [boardEnabled]);

  // Le fichier d'une nouvelle conversation est apparu : son vrai titre prend le relais.
  useEffect(() => {
    setPending((ps) => (ps.some((s) => knownIds.has(s.id)) ? ps.filter((s) => !knownIds.has(s.id)) : ps));
  }, [knownIds]);

  // Un projet archivé où une nouvelle conversation est apparue (Claude Desktop, terminal
  // externe) revient dans la barre latérale ; ses conversations archivées y restent.
  useEffect(() => {
    if (!scan || !config) return;
    const awake = scan.projects.filter((p) => config.projects[p.key]?.archived && p.sessions.length > 0).map((p) => p.key);
    if (awake.length === 0) return;
    updateConfig((c) => ({
      ...c,
      projects: Object.fromEntries(Object.entries(c.projects).map(([k, v]) => [k, awake.includes(k) ? { ...v, archived: null } : v])),
    }));
  }, [scan, config, updateConfig]);

  // Sélectionne par défaut le projet le plus récemment actif.
  useEffect(() => {
    if (selection || !scan || !config) return;
    const first = [...scan.projects]
      .filter((p) => !p.isTemp && !config.projects[p.key]?.archived)
      .sort((a, b) => (b.lastActivity ?? "").localeCompare(a.lastActivity ?? ""))[0];
    if (first) setSelection({ kind: "project", key: first.key });
  }, [scan, config, selection]);

  // Changer d'onglet de conversation : le projet sélectionné (surligné dans la barre latérale,
  // affiché au retour sur « Projets ») devient celui de la conversation.
  // Un hub sélectionné reste sélectionné quand on ouvre l'une de ses conversations : l'onglet
  // « Projets » y ramène.
  useEffect(() => {
    if (activeTerminal === null) return;
    const key = [...projects.values()].find((p) => p.sessions.some((s) => s.id === activeTerminal))?.key;
    if (!key) return;
    setSelection((sel) => {
      if ((sel?.kind === "project" || sel?.kind === "chantier") && sel.key === key) return sel;
      if (sel?.kind === "hub" && config?.hubs?.some((h) => h.id === sel.id && h.members.some((m) => m.conversationId === activeTerminal))) return sel;
      return { kind: "project", key };
    });
  }, [activeTerminal, projects, config]);

  // Un hub supprimé ou archivé n'est plus affiché.
  useEffect(() => {
    if (!config) return;
    setSelection((sel) => (sel?.kind === "hub" && !activeHubs(config).some((h) => h.id === sel.id) ? null : sel));
  }, [config]);

  // ---- Module Review ----------------------------------------------------------------------
  // Fin de la boucle automatique d'une review : la fenêtre de diff s'ouvre. Review de la file du
  // Chantier : pas de fenêtre ; approuvée, son reviewer (déjà arrêté par la boucle) perd son onglet.
  const closeReviewerTabRef = useRef<(reviewerId: string) => void>(() => {});
  useEffect(
    () =>
      onLoopFinished((authorId, reason, review) => {
        if (opensDiffWindow(review)) return void openReviewWindow(authorId).catch(showError);
        if (reason === "approved" && review) closeReviewerTabRef.current(review.reviewerId);
      }),
    [showError],
  );
  // Boucles d'une session précédente, et « Repasser par le reviewer » demandé depuis une
  // fenêtre de diff (la boucle tourne dans la fenêtre principale, qui verrouille la saisie).
  useEffect(() => {
    void recoverOrphanLoops();
    const off = listen<string>(EVT_REVIEW_RESUME, (e) => void resumeReview(e.payload).catch(showError));
    return () => void off.then((f) => f());
  }, [showError]);
  // Review approuvée (poussée ou soumise) : archivage du reviewer, défini plus bas.
  const archiveReviewerRef = useRef<(reviewerId: string) => Promise<void>>(async () => {});
  useEffect(() => {
    const off = listen<{ authorId: string; reviewerId: string }>(EVT_REVIEW_APPROVED, (e) =>
      void archiveReviewerRef.current(e.payload.reviewerId).catch(showError),
    );
    return () => void off.then((f) => f());
  }, [showError]);

  // Notifications système (voir src/notify.ts) : le contexte est relu à chaque changement d'état.
  const notifyTarget = useRef<NotifyTarget | null>(null);
  useEffect(() => startNotifications(() => notifyTarget.current), []);

  // Files de tickets du Chantier (voir src/modules/chantier/queueRunner.ts) : suivies au niveau
  // de l'app, vue Chantier ouverte ou non. `useQueues` fait redessiner l'app quand une file
  // change (la conversation du ticket en cours n'est jamais mise en veille).
  useQueues();
  const queueHost = useRef<QueueHost | null>(null);
  useEffect(
    () =>
      startQueueRunner({
        config: () => configRef.current,
        projectPath: (key) => queueHost.current?.projectPath(key) ?? null,
        projectName: (key) => queueHost.current?.projectName(key) ?? key,
        launch: (key, path, prompt, started) => queueHost.current?.launch(key, path, prompt, started) ?? Promise.resolve(t("pendingPrompts.error.notStarted")),
        applyConfig: (cfg) => queueHost.current?.applyConfig(cfg),
      }),
    [],
  );

  // Fonctions stables passées à la barre latérale et à la vue projet (mémorisées) : elles
  // appellent toujours la version du dernier rendu (voir src/useStable.ts).
  const stable = useStable();

  if (!config || !scan) {
    return <div className="loading-screen">{t("app.loading")}</div>;
  }

  const selectedProject = selection?.kind === "project" ? projects.get(selection.key) : undefined;
  const boardProject = selection?.kind === "chantier" && boardEnabled ? projects.get(selection.key) : undefined;
  dialogOpen.current = dialog !== null;

  // ---- Actions sur les projets / catégories -------------------------------------------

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
    const ok = await ask(t("app.category.deleteConfirm", { name: cat.name, count: cat.projectKeys.length }), {
      title: t("app.category.deleteTitle"),
      kind: "warning",
      okLabel: t("common.delete"),
      cancelLabel: t("common.cancel"),
    });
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
    setSelection(null);
  };

  const launch = (path: string | null, sessionId?: string) => {
    if (!path) return;
    api
      .launchClaude(path, sessionId)
      .then(() => toast(sessionId ? t("app.launch.resume") : t("app.launch.new")))
      .catch(showError);
  };

  // ---- Terminal intégré ----------------------------------------------------------------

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
      setActiveTerminal(s.id);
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
        const ok = await ask(t("app.openElsewhere.confirm", { message: msg }), {
          title: t("app.maybeActive.title"),
          kind: "warning",
          okLabel: t("app.maybeActive.continue"),
          cancelLabel: t("common.cancel"),
        });
        if (!ok) {
          opening.current.delete(s.id);
          return;
        }
      }
    }
    opening.current.delete(s.id);
    setTerminals((ts) => (ts.some((t) => t.sessionId === s.id) ? ts : [...ts, { sessionId: s.id, cwd, title: s.title }]));
    setActiveTerminal(s.id);
  };

  /**
   * Nouvelle conversation dans le terminal intégré : `claude --session-id <id>` dans le
   * dossier du projet, avec un identifiant choisi ici. Elle apparaît tout de suite dans la
   * liste (titre provisoire) et sera rangée dans `sectionId` (null = « Sans section »).
   * `opts.title` : titre provisoire ; `opts.inWorktree` : worktree existant dans lequel elle
   * tourne (`path` est alors son dossier) ; `opts.copyOf` : conversation dupliquée (copie
   * lancée avec `--fork-session`, rangée juste après elle) ; `opts.name` : nom donné à la
   * conversation (`claude --name`, par exemple un ticket du Chantier), aussi titre provisoire.
   * Renvoie son identifiant.
   */
  const startNewConversation = (
    projectKey: string,
    path: string | null,
    sectionId: string | null,
    worktree?: string,
    opts?: { title?: string; inWorktree?: WorktreeInfo | null; copyOf?: SessionInfo; name?: string; background?: boolean },
  ): string | null => {
    if (!path) return null;
    const id = newId();
    const title = opts?.name || opts?.title || newConversationTitle();
    if (opts?.name) startWithName(id, opts.name);
    const now = new Date();
    const source = opts?.copyOf;
    if (source) {
      startAsFork(id, source.id);
      setCopies((m) => new Map(m).set(id, { sourceId: source.id, sourceTitle: source.title, title }));
    }
    // Dans un nouveau worktree (`worktree` défini, vide = nom choisi par Claude Code) :
    // badge « worktree » tout de suite ; le vrai chemin arrive avec le fichier (ticket 08).
    if (worktree !== undefined) startInNewWorktree(id, worktree);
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
    placeIn.current.set(id, { projectKey, sectionId, after: source?.id });
    setPending((ps) => [...ps, session]);
    setTerminals((ts) => [...ts, { sessionId: id, cwd: path, title, isNew: true }]);
    // En arrière-plan (ticket lancé par la file du Chantier) : l'onglet s'ouvre sans prendre le focus.
    if (!opts?.background) setActiveTerminal(id);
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

  /**
   * « Dupliquer » (menu d'une conversation, d'un onglet, palette) : nouvel onglet avec
   * `claude --resume <id> --fork-session --session-id <copie>` en mode interactif (ADR 0001),
   * dans le dossier de l'originale (son worktree le cas échéant). La copie est rangée dans la
   * section de l'originale, juste sous elle, titrée « <titre> (copie) » (voir src/duplicate.ts).
   */
  /** Seule une conversation qui a un fichier peut être dupliquée. */
  const canDuplicate = (sessionId: string) => {
    const found = findSession(sessionId);
    return !!found && !found.s.provisional;
  };
  const duplicateConversation = (sessionId: string) => {
    const found = findSession(sessionId);
    if (!found || found.s.provisional) return; // pas encore de fichier : rien à copier
    const { s, p } = found;
    const cwd = terminals.find((x) => x.sessionId === sessionId)?.cwd ?? s.cwd ?? p.path;
    startNewConversation(p.key, cwd, null, undefined, { title: t("conversation.duplicate.title", { title: s.title }), inWorktree: s.worktree, copyOf: s });
  };

  /**
   * Démarre la conversation et, pour un prompt en attente, lui envoie son texte (voir plus bas).
   * Prompt venu d'un ticket du Chantier : la conversation sera liée au ticket une fois `claude` démarré.
   */
  const startAndSend = (projectKey: string, path: string, sectionId: string | null, worktree: string | undefined, prompt?: PendingPrompt) => {
    const id = startNewConversation(projectKey, path, sectionId, worktree, prompt?.name ? { name: prompt.name } : undefined);
    if (!prompt) return;
    const place = id ? placeIn.current.get(id) : undefined;
    if (place && prompt.chantier) place.ticket = prompt.chantier.ticket;
    if (id) sendPendingPrompt(id, projectKey, prompt);
    else setPromptRun(prompt.id, { status: "error", error: t("pendingPrompts.error.noFolder") });
  };

  /**
   * Lance un prompt en attente : même parcours que « Nouvelle conversation » (fenêtre de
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
   * Ticket lancé par une file du Chantier : comme « Lancer » (nom, section du lot, lien
   * ticket ↔ conversation), mais sans fenêtre de worktree (la file tourne sans surveillance)
   * et sans passer par les futurs prompts. Renvoie null une fois le premier message envoyé,
   * sinon le texte de l'erreur.
   */
  const launchQueuedTicket = async (projectKey: string, path: string, prompt: PendingPrompt, started: (sessionId: string) => void): Promise<string | null> => {
    let sectionId: string | null = null;
    const cfg = configRef.current;
    if (prompt.chantier && cfg) {
      const placed = lotSection(cfg, projectKey, prompt.chantier.lot, prompt.chantier.lotTitle);
      if (placed.config !== cfg) {
        configRef.current = placed.config;
        updateConfigRef.current(() => placed.config);
      }
      sectionId = placed.sectionId;
    }
    const id = startNewConversation(projectKey, path, sectionId, undefined, { name: prompt.name || undefined, background: true });
    if (!id) return t("pendingPrompts.error.noFolder");
    const place = placeIn.current.get(id);
    if (place && prompt.chantier) place.ticket = prompt.chantier.ticket;
    started(id);
    return (await sendWhenReady(id, prompt.text)) ? null : t("pendingPrompts.error.notStarted");
  };
  queueHost.current = {
    config: () => configRef.current,
    projectPath: (key) => projects.get(key)?.path ?? null,
    projectName: (key) => {
      const p = projects.get(key);
      return p && config ? projectName(p, config) : key;
    },
    launch: launchQueuedTicket,
    applyConfig: setConfig,
  };

  const sendPendingPrompt = async (sessionId: string, projectKey: string, prompt: PendingPrompt) => {
    if (await sendWhenReady(sessionId, prompt.text)) {
      setPromptRun(prompt.id, null);
      updateConfigRef.current((c) => removePendingPrompt(c, projectKey, prompt.id));
    } else {
      setPromptRun(prompt.id, { status: "error", error: t("pendingPrompts.error.notStarted") });
    }
  };

  /**
   * `claude` a démarré : une nouvelle conversation est rangée dans sa section, et liée à son
   * ticket si elle vient du Chantier. Fait après le lancement, pour que le backend garde sa
   * place (terminal ouvert) même sans fichier.
   */
  const terminalStarted = (t: OpenTerminal) => {
    // Nouvel exécutant : rangé dans son hub une fois son terminal ouvert (sans fichier, il
    // serait sinon retiré du hub au scan suivant).
    const hubId = joinHub.current.get(t.sessionId);
    if (hubId) {
      joinHub.current.delete(t.sessionId);
      api.hubSetMember(hubId, t.sessionId, "executant").then(setConfig).catch(showError);
    }
    const place = placeIn.current.get(t.sessionId);
    if (!place) return;
    placeIn.current.delete(t.sessionId);
    const { projectKey, sectionId, after, ticket } = place;
    if (!after && !sectionId && !ticket) return;
    updateConfigRef.current((c) => {
      let next = c;
      if (after) next = putConversationAfter(next, projectKey, after, t.sessionId);
      else if (sectionId) next = putConversationInSection(next, projectKey, sectionId, t.sessionId);
      if (ticket) next = linkConversation(next, projectKey, ticket, t.sessionId);
      return next;
    });
  };

  /** Nouvelle conversation fermée sans message (aucun fichier) : elle disparaît, de sa section aussi. */
  const dropIfEmpty = async (id: string) => {
    const fresh = await api.scan().catch(() => null);
    if (!fresh) return;
    setScan(fresh);
    if (fresh.projects.some((p) => p.sessions.some((s) => s.id === id))) return;
    placeIn.current.delete(id);
    joinHub.current.delete(id);
    setPending((ps) => ps.filter((s) => s.id !== id));
    updateConfigRef.current((c) => unlinkConversation(putConversationInSection(c, "", null, id), id));
  };

  /**
   * Retire un onglet de la barre en figeant l'ordre affiché : regroupés, les groupes suivent leur
   * premier onglet dans la liste, et fermer cet onglet pourrait sinon les faire changer de place.
   */
  const dropTab = (sessionId: string) => {
    const order = removeTab(tabs, (t) => t.sessionId === sessionId).map((t) => t.sessionId);
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
    setTerminals((ts) => ts.filter((x) => x.sessionId !== sessionId).sort((a, b) => rank(a.sessionId) - rank(b.sessionId)));
  };

  const closeTerminal = async (tab: OpenTerminal) => {
    // On ne prévient que si fermer interromprait quelque chose : l'agent travaille, ou une
    // action attend ta permission. Une conversation qui attend simplement ton message se ferme
    // sans question : elle reste enregistrée et se reprend plus tard.
    const warning = isTerminalRunning(tab.sessionId) ? interruptionWarning(getActivity(tab.sessionId)) : null;
    if (warning) {
      const ok = await ask(t("app.closeConversation.confirm", { warning, title: tab.title }), {
        title: t("app.closeConversation.title"),
        kind: "warning",
        okLabel: t("common.close"),
        cancelLabel: t("common.cancel"),
      });
      if (!ok) return;
    }
    await killTerminal(tab.sessionId).catch(() => {});
    releasedAt.current.set(tab.sessionId, Date.now());
    dropTab(tab.sessionId);
    setActiveTerminal((a) => (a === tab.sessionId ? null : a));
    if (tab.isNew) await dropIfEmpty(tab.sessionId);
  };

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
    const blocked = handoffBlocker(getActivity(tab.sessionId), null);
    if (blocked) {
      toast(blocked, true);
      return;
    }
    dropTab(tab.sessionId);
    setActiveTerminal((a) => (a === tab.sessionId ? null : a));
    runAnalysis(tab.sessionId, tab.cwd).then(() => releasedAt.current.set(tab.sessionId, Date.now()));
  };

  /**
   * Onglets avec le titre à jour (le vrai titre remplace « Nouvelle conversation ») et, si le
   * réglage est activé, leur groupe : le hub (non archivé) de la conversation, sinon son projet
   * (couleur du projet, sinon de sa catégorie).
   */
  /** Couleur d'un projet pour le liseré de ses onglets : la sienne, sinon celle de sa catégorie. */
  const projectColor = (key: string): string | null =>
    config?.projects[key]?.color ?? config?.categories.find((c) => c.projectKeys.includes(key))?.color ?? null;
  const tabs: TabInfo[] = terminals.map((t) => {
    const p = [...projects.values()].find((x) => x.sessions.some((s) => s.id === t.sessionId));
    const title = p?.sessions.find((s) => s.id === t.sessionId)?.title;
    const tab: TabInfo = title && title !== t.title ? { ...t, title } : t;
    if (config?.groupTabs === false) return tab;
    const hub = config ? hubOf(config, t.sessionId)?.hub : undefined;
    if (hub && !hub.archived) return { ...tab, group: { key: `hub:${hub.id}`, kind: "hub", name: hub.name, color: hub.color } };
    if (p) return { ...tab, group: { key: `project:${p.key}`, kind: "project", name: projectName(p, config), color: projectColor(p.key) } };
    const folder = t.cwd.split(/[\\/]/).filter(Boolean).pop() ?? t.cwd;
    return { ...tab, group: { key: `cwd:${t.cwd}`, kind: "project", name: folder, color: null } };
  });
  /** Glisser-déposer d'un groupe d'onglets : ses conversations passent à la place du groupe visé. */
  const moveTabGroup = (from: string, to: string) => {
    const order = moveGroup(tabs, from, to).map((t) => t.sessionId);
    const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
    setTerminals((ts) => [...ts].sort((a, b) => rank(a.sessionId) - rank(b.sessionId)));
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
  notifyTarget.current = {
    config,
    activeTab: searchOpen ? null : activeTerminal,
    titleOf: (id) => tabs.find((tb) => tb.sessionId === id)?.title ?? findSession(id)?.s.title ?? null,
    openTab: (id) => {
      if (!terminals.some((tb) => tb.sessionId === id)) return;
      setSearchOpen(false);
      setActiveTerminal(id);
    },
  };

  // ---- Hand off (voir src/handoff.ts) ----------------------------------------------------

  /** Conversation et projet affiché qui la contient (null : archivée ou disparue). */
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

  const findSession = (id: string): { s: SessionInfo; p: ProjectInfo } | null => {
    for (const p of projects.values()) {
      const s = p.sessions.find((x) => x.id === id);
      if (s) return { s, p };
    }
    return null;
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
    const blocked = handoffBlocker(getActivity(sessionId), null);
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
      if (!(await sendWhenReady(successorId, r.summary.firstMessage))) {
        toast(t("app.handoff.notStarted"), true);
        return;
      }
      // La parente : terminal arrêté et onglet fermé (son fichier va être déplacé), puis archivée.
      await killTerminal(sessionId).catch(() => {});
      releasedAt.current.set(sessionId, Date.now());
      setTerminals((ts) => ts.filter((x) => x.sessionId !== sessionId));
      setActiveTerminal((a) => (a === sessionId ? successorId : a));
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
  closeReviewerTabRef.current = (reviewerId: string) => {
    setTerminals((ts) => ts.filter((x) => x.sessionId !== reviewerId));
    setActiveTerminal((a) => (a === reviewerId ? null : a));
  };
  // Review approuvée : la conversation du reviewer est fermée et archivée (voir l'abonnement
  // plus haut, avant le premier rendu).
  archiveReviewerRef.current = async (reviewerId: string) => {
    await killTerminal(reviewerId).catch(() => {});
    closeReviewerTabRef.current(reviewerId);
    const found = findSession(reviewerId);
    if (found) setConfig(await api.archiveSession(found.s.projectKey, reviewerId, true));
    toast(t("review.approve.done"));
    refresh();
  };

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
    setActiveTerminal(reviewerId);
  };

  /**
   * `/pair-review [agent]` dans une conversation : lance la review de son travail (module
   * Review). Reviewer inconnu : rejetée avec une `InputError`, affichée sous la zone de saisie.
   */
  const runReview = async (term: OpenTerminal, agent: string | null) => {
    const found = findSession(term.sessionId);
    const projectKey = found?.p.key ?? pending.find((s) => s.id === term.sessionId)?.projectKey ?? "";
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
      setSearchOpen(false);
      setSearchFocus({ projectKey: archive.projectKey, sessionId: id, archived: true, line: null, uuid: null });
      setSelection({ kind: "archives" });
      setActiveTerminal(null);
      return;
    }
    const found = findSession(id);
    if (found) openInTerminal(found.s, found.p.path);
    else toast(t("app.conversationMissing"), true);
  };

  // ---- Archives / Corbeille -------------------------------------------------------------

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
      const ok = await ask(t("app.maybeActive.confirm", { message: msg }), {
        title: t("app.maybeActive.title"),
        kind: "warning",
        okLabel: t("app.maybeActive.continue"),
        cancelLabel: t("common.cancel"),
      });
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
    const ok = await ask(t("app.conversation.trashConfirm", { title: s.title }), {
      title: t("app.conversation.trashTitle"),
      kind: "warning",
      okLabel: t("app.moveToTrash"),
      cancelLabel: t("common.cancel"),
    });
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
      (await ask(t(trash ? "app.bulk.trashConfirm" : "app.bulk.archiveConfirm", { count: list.length, titles: titleList(list) }), {
        title: trash ? t("app.bulk.trashTitle") : t("app.bulk.archiveTitle"),
        kind: "warning",
        okLabel: trash ? t("app.moveToTrash") : t("common.archive"),
        cancelLabel: t("common.cancel"),
      }));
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
      const go = await ask(t("app.bulk.activeConfirm", { count: active.length, titles: titleList(active) }), {
        title: t("app.bulk.activeTitle"),
        kind: "warning",
        okLabel: trash ? t("app.bulk.trashToo") : t("app.bulk.archiveToo"),
        cancelLabel: t("app.bulk.ignore"),
      });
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
   * Archive un projet : toutes ses conversations (worktrees compris) partent dans les
   * archives, puis le projet est masqué de la barre latérale. Il garde sa catégorie, sa
   * couleur et ses sections. S'il reste une conversation (ignorée ou en échec), le projet
   * n'est pas archivé.
   */
  const archiveProject = async (p: ProjectInfo) => {
    const name = projectName(p, config);
    if (terminals.some((t) => p.sessions.some((s) => s.id === t.sessionId))) {
      toast(t("app.project.closeTabsFirst", { name }), true);
      return;
    }
    const sessions = p.sessions.filter((s) => !s.provisional);
    const n = sessions.length;
    const ok = await ask(t("app.project.archiveConfirm", { name, count: n }), {
      title: t("app.project.archiveTitle"),
      kind: "warning",
      okLabel: t("app.project.archiveTitle"),
      cancelLabel: t("common.cancel"),
    });
    if (!ok) return;
    let ids: string[] = [];
    if (n > 0) {
      const r = await bulkSessionAction(sessions, "archive", true);
      if (!r) return;
      if (r.remaining > 0) {
        toast(t("app.project.notArchived", { name, count: r.remaining }), true);
        return;
      }
      ids = r.done.map((s) => s.id);
    }
    try {
      setConfig(await api.markProjectArchived(p.key, ids));
      toast(t("app.project.archived", { name }));
      setSelection((sel) => (sel?.kind === "project" && sel.key === p.key ? null : sel));
    } catch (e) {
      showError(e);
    }
  };

  const restoreProject = async (key: string, name: string) => {
    try {
      const r = await api.restoreProject(key);
      setConfig(r.config);
      toast(t("app.project.restored", { name, count: r.restored }));
      if (r.errors.length > 0) toast(t("app.restore.errors", { count: r.errors.length, list: shortList(r.errors.map(errorMessage)) }), true);
    } catch (e) {
      showError(e);
    }
    await refresh();
  };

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
    const ok = await ask(t("app.archive.trashConfirm", { title: a.title }), {
      title: t("app.archive.trashTitle"),
      kind: "warning",
      okLabel: t("app.moveToTrash"),
      cancelLabel: t("common.cancel"),
    });
    if (!ok) return;
    try {
      setConfig(await api.trashArchive(a.sessionId));
      toast(t("app.archive.trashed"));
    } catch (e) {
      showError(e);
    }
  };

  // ---- Hubs (voir src/hubs.ts) ------------------------------------------------------------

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
    const hub = config.hubs?.find((h) => h.id === hubId);
    if (!hub || hub.members.some((m) => m.conversationId === sessionId)) return;
    hubCall(() => api.hubSetMember(hubId, sessionId, defaultRole(hub)));
  };

  /**
   * Archive un hub : ses conversations partent dans les archives (comme pour un projet), puis
   * le hub est masqué de la barre latérale. S'il reste une conversation (ignorée ou en échec),
   * le hub n'est pas archivé. Les membres déjà archivés seuls restent dans les archives à la
   * restauration du hub.
   */
  const archiveHub = async (hub: Hub) => {
    const sessions = hub.members.flatMap((m) => {
      const found = findSession(m.conversationId);
      return found && !found.s.provisional ? [found.s] : [];
    });
    if (terminals.some((t) => sessions.some((s) => s.id === t.sessionId))) {
      toast(t("app.hub.closeTabsFirst", { name: hub.name }), true);
      return;
    }
    const n = sessions.length;
    const ok = await ask(t("app.hub.archiveConfirm", { name: hub.name, count: n }), {
      title: t("app.hub.archiveTitle"),
      kind: "warning",
      okLabel: t("app.hub.archiveTitle"),
      cancelLabel: t("common.cancel"),
    });
    if (!ok) return;
    let ids: string[] = [];
    if (n > 0) {
      const r = await bulkSessionAction(sessions, "archive", true);
      if (!r) return;
      if (r.remaining > 0) {
        toast(t("app.hub.notArchived", { name: hub.name, count: r.remaining }), true);
        return;
      }
      ids = r.done.map((s) => s.id);
    }
    try {
      setConfig(await api.hubMarkArchived(hub.id, ids));
      toast(t("app.hub.archived", { name: hub.name }));
    } catch (e) {
      showError(e);
    }
  };

  const restoreHub = async (hub: Hub) => {
    try {
      const r = await api.hubRestore(hub.id);
      setConfig(r.config);
      toast(t("app.hub.restored", { name: hub.name, count: r.restored }));
      if (r.errors.length > 0) toast(t("app.restore.errors", { count: r.errors.length, list: shortList(r.errors.map(errorMessage)) }), true);
    } catch (e) {
      showError(e);
    }
    await refresh();
  };

  const deleteHub = async (hub: Hub) => {
    const ok = await ask(t("app.hub.deleteConfirm", { name: hub.name }), {
      title: t("app.hub.deleteTitle"),
      kind: "warning",
      okLabel: t("common.delete"),
      cancelLabel: t("common.cancel"),
    });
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
    const hub = config.hubs?.find((h) => h.id === d.hubId);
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
      .filter((p) => p.path && p.exists && !config.projects[p.key]?.archived && (!p.isTemp || config.showTempProjects))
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
    const hub = config.hubs?.find((h) => h.id === hubId);
    const coordinator = hub ? coordinatorOf(hub) : null;
    const p = projects.get(r.projectKey);
    if (!hub || !coordinator || !p?.path) return;
    // Nom de messagerie relu au dernier moment : il change à chaque lancement du coordinateur.
    const messagingName = await messagesApi.messagingName(coordinator.conversationId).catch(() => null);
    const text = executorFirstMessage(r.task, hub.name, { messagingName, title: conversationTitle(coordinator.conversationId) ?? "coordinateur" });
    const firstLine = r.task.split(/\r?\n/)[0].trim();
    const title = firstLine.length > 60 ? firstLine.slice(0, 59) + "…" : firstLine;
    const id = startNewConversation(p.key, p.path, null, r.worktree ?? undefined, { title: title || newConversationTitle() });
    if (!id) return;
    joinHub.current.set(id, hub.id);
    if (!(await sendWhenReady(id, text))) toast(t("app.hub.executorNotStarted"), true);
  };

  /** Ouvre la « Vue Hub » dans la zone principale, comme un projet. */
  const openHub = (hubId: string) => {
    setSearchOpen(false);
    setSearchFocus(null);
    setSelection({ kind: "hub", id: hubId });
    setActiveTerminal(null);
  };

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

  // ---- Propositions de skills (module Skills, src/modules/skills/) -------------------------------------

  /** Fenêtre « Skills proposés » : son ouverture compte comme une revue (le rappel disparaît). */
  const openSkills = () => {
    setDialog({ kind: "skills" });
    api.skillsMarkReviewed().catch(() => {}).finally(refreshSkills);
  };

  const normPath = (p: string) => p.replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
  const samePath = (a: string, b: string) => normPath(a) === normPath(b);
  const projectAt = (path: string) => [...projects.values()].find((p) => p.path && samePath(p.path, path));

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

  const refuseSkill = (proposal: SkillProposal) => {
    api.skillsSetStatus(proposal.id, "refused").catch(showError).finally(refreshSkills);
  };

  // ---- Recherche globale ------------------------------------------------------------------

  /** Ouvre une conversation trouvée : son projet (ou les archives) avec la conversation repérée. */
  const openSearchResult = (s: SessionHits, hit: SearchHit | undefined) => {
    const archived = s.archived || !projects.has(s.projectKey);
    setSearchFocus({ projectKey: s.projectKey, sessionId: s.sessionId, archived, line: hit?.line ?? null, uuid: hit?.uuid ?? null });
    // Conversation ouverte dans un onglet : on y va, et l'interface de conversation défile
    // jusqu'au message trouvé.
    if (!s.archived && terminals.some((t) => t.sessionId === s.sessionId)) {
      setSearchOpen(false);
      setActiveTerminal(s.sessionId);
      return;
    }
    setSelection(archived ? { kind: "archives" } : { kind: "project", key: s.projectKey });
    setSearchOpen(false);
    setActiveTerminal(null);
  };

  // ---- Navigation (barre latérale, palette de commandes) --------------------------------

  /** Affiche une vue de la zone principale (projet, hub, archives, usage). */
  const selectView = (s: Selection) => {
    setSearchOpen(false);
    setSearchFocus(null);
    setSelection(s);
    setActiveTerminal(null);
  };
  const openGlobalSearch = () => {
    setActiveTerminal(null);
    setSearchOpen(true);
  };
  const openSettings = () => setDialog({ kind: "settings" });

  /**
   * Commandes de la palette (Ctrl+K), construites à l'ouverture seulement : conversations
   * ouvertes, actions, autres conversations (les plus récentes d'abord), projets. Chacune
   * appelle une action existante.
   */
  const paletteCommands = (): Command[] => {
    const visible = [...projects.values()].filter((p) => !config.projects[p.key]?.archived && (!p.isTemp || config.showTempProjects));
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
      ...(currentProject?.path
        ? [action("new", t("app.palette.newConversation", { project: projectName(currentProject, config) }), () => void newConversation(currentProject.key, currentProject.path, null))]
        : []),
      action("search", t("sidebar.footer.searchAll"), openGlobalSearch, t("app.palette.searchShortcut", { mod: modKey })),
      ...(tab
        ? [
            action("close", t("app.palette.closeTab", { title: tab.title }), () => void closeTerminal(tab)),
            action("export", t("app.palette.exportTab", { title: tab.title }), () => void exportMarkdown(tab.sessionId, tab.cwd, tab.title)),
            ...(canDuplicate(tab.sessionId) ? [action("duplicate", t("app.palette.duplicateTab", { title: tab.title }), () => duplicateConversation(tab.sessionId))] : []),
          ]
        : []),
      action("settings", t("sidebar.header.settings"), openSettings),
      action("archives", t("sidebar.header.archives"), () => selectView({ kind: "archives" })),
      action("usage", t("sidebar.footer.usage"), () => selectView({ kind: "usage" })),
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

  // ---- Rendu ----------------------------------------------------------------------------

  // Projet courant de la barre latérale : celui de la conversation affichée, sinon le projet sélectionné.
  const activeProject =
    activeTerminal !== null ? [...projects.values()].find((p) => p.sessions.some((s) => s.id === activeTerminal)) : undefined;
  const currentProject = activeProject ?? selectedProject ?? boardProject;

  const shownHub = selection?.kind === "hub" ? (activeHubs(config).find((h) => h.id === selection.id) ?? null) : null;
  const conversationLinks = { titleOf: conversationTitle, open: openConversationById };

  const defaultCategory = selectedProject ? config.categories.find((c) => c.projectKeys.includes(selectedProject.key))?.id ?? null : null;

  return (
    <ConversationLinksContext.Provider value={conversationLinks}>
    <ShowThinkingContext.Provider value={config.showThinking !== false}>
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
        onDuplicateConversation={stable.fn("sidebar.duplicate", (s: SessionInfo) => duplicateConversation(s.id))}
      />

      <div className="main-column">
      <TerminalTabBar terminals={tabs} home={shownHub ? "hub" : boardProject ? "chantier" : "project"} active={activeTerminal} onSelect={(id) => {
        // « Projets » : retour au projet de la conversation qu'on quitte (ou au hub, ou au
        // chantier de ce projet, affiché).
        if (id === null && activeProject && !shownHub && boardProject?.key !== activeProject.key) {
          setSearchOpen(false);
          setSelection({ kind: "project", key: activeProject.key });
        }
        setActiveTerminal(id);
      }} onClose={closeTerminal} onExport={(tab) => exportMarkdown(tab.sessionId, tab.cwd, tab.title)} onDuplicate={(tab) => duplicateConversation(tab.sessionId)} canDuplicate={(tab) => canDuplicate(tab.sessionId)} onMoveGroup={moveTabGroup} onMoveTab={moveTab} isKeptAwake={(id) => keptAwake(config, id)} onToggleKeepAwake={(tab) => updateConfig((c) => setKeepAwake(c, tab.sessionId, !keptAwake(c, tab.sessionId)))} extra={skillsEnabled(config) && skillListing?.due ? <SkillsReminder onOpen={openSkills} /> : null} />
      <TerminalStack
        terminals={terminals}
        active={activeTerminal}
        onClose={closeTerminal}
        onStarted={terminalStarted}
        focus={searchFocus}
        onDismissSuggestion={(s) => {
          dismissLocal(s.sessionId);
          updateConfig((c) => dismissSuggestion(c, s));
        }}
        onTyping={(id, cold) => noteTyping(id, config, cold)}
        sleepAfterMs={(id) => (isQueueConversation(id) ? null : sleepDelayFor(config, id))}
        cacheAlertPercent={(id) => cacheAlertThreshold(config, id)}
        onMuteCacheAlert={(id) => updateConfig((c) => muteCacheAlert(c, id))}
        permissionCards={config?.permissionCards !== false}
        suggestionActions={{ [ACTION_HUB]: { run: acceptHubSuggestion } }}
        onHandoff={startHandoff}
        onCheckSkill={skillsEnabled(config) ? finishTerminal : undefined}
        lineageOf={lineageOf}
        onOpenConversation={openConversationById}
        onReview={reviewEnabled(config) ? runReview : undefined}
        onManageReviewers={(term, create) =>
          setDialog({ kind: "settings", tab: "review", reviewers: { projectKey: (findSession(term.sessionId)?.p ?? projectAt(term.cwd))?.key ?? null, create } })
        }
        onOpenReview={(id) => void openReviewWindow(id).catch(showError)}
        onOpenReviewer={openReviewer}
        onAddPrompt={(id) => {
          const found = findSession(id);
          if (found) setDialog({ kind: "addPendingPrompt", projectKey: found.p.key });
          else toast(t("pendingPrompts.noProject"), true);
        }}
        boardOf={(id) => {
          const key = findSession(id)?.p.key;
          return key && boardProjects.has(key) ? () => selectView({ kind: "chantier", key }) : undefined;
        }}
      />
      {activeTerminal !== null ? null : searchOpen ? (
        <GlobalSearch
          config={config}
          projects={projects}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          onOpen={openSearchResult}
          onClose={() => setSearchOpen(false)}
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
          titleOf={stable.fn("cv.titleOf", (id: string) => findSession(id)?.s.title ?? config.archives.find((a) => a.sessionId === id)?.title ?? null)}
          onBack={stable.fn("cv.back", () => selectView({ kind: "project", key: boardProject.key }))}
          onError={showError}
        />
      ) : selection?.kind === "usage" ? (
        <UsageView config={config} projects={projects} onOpenConversation={openConversationById} onError={showError} />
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
              const fresh = await api.getConfig();
              const prefs = { ...fresh.projects[key], ...(r.displayName ? { displayName: r.displayName } : {}) };
              const next: Config = {
                ...fresh,
                projects: { ...fresh.projects, [key]: prefs },
                categories: fresh.categories.map((cat) => {
                  const keys = cat.projectKeys.filter((k) => k !== key);
                  return { ...cat, projectKeys: cat.id === r.categoryId ? [...keys, key] : keys };
                }),
              };
              setConfig(await api.saveConfig(next));
              await refresh();
              setSelection({ kind: "project", key });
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
          const hub = config.hubs?.find((h) => h.id === dialog.hubId);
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
      {dialog?.kind === "settings" && <SettingsDialog config={config} initialTab={dialog.tab} reviewers={dialog.reviewers} projects={[...projects.values()]} onChange={updateConfig} onClose={() => setDialog(null)} />}

      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={"toast" + (t.error ? " error" : "")}>
            <span>{t.text}</span>
            <button className="icon-btn bare" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}>
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
    </div>
    </ShowThinkingContext.Provider>
    </ConversationLinksContext.Provider>
  );
}

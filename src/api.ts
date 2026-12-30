// Types et appels au backend Rust (voir src-tauri/src/lib.rs). La plupart des commandes
// passent par `api` ; quelques modules (terminal, conversation, activité…) appellent `invoke`
// directement.

import type { Draft, SavedDraft } from "./drafts";
import type { SkillFile } from "./skillFiles";
import { hasKey, t, type Vars } from "./i18n";
import { invoke } from "@tauri-apps/api/core";

type TitleSource = "custom" | "ai" | "prompt" | "none";

/** Worktree (`<projet>\.claude\worktrees\<nom>`) dans lequel tourne une conversation. */
export interface WorktreeInfo {
  name: string;
  /** Dossier du worktree : c'est là que `claude --resume` doit être lancé. */
  path: string;
  exists: boolean;
}

export interface SessionInfo {
  id: string;
  /** Dossier où est rangé le fichier (clé de stockage) ; pour un worktree, différent du projet affiché. */
  projectKey: string;
  cwd: string | null;
  title: string;
  titleSource: TitleSource;
  firstPrompt: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  messageCount: number;
  fileSize: number;
  modifiedMs: number;
  skippedLines: number;
  /** Conversation d'un worktree, rangée sous son projet parent. */
  worktree?: WorktreeInfo | null;
  /**
   * Poids du contexte de départ : entrée + cache écrit + cache lu de la première réponse
   * (prompt système, CLAUDE.md, outils MCP, skills, premier message). Absent si inconnu.
   */
  startTokens?: number | null;
  /**
   * Interface uniquement : nouvelle conversation lancée dans le terminal intégré dont le
   * fichier n'existe pas encore (titre provisoire « Nouvelle conversation »).
   */
  provisional?: boolean;
}

/** Serveur MCP déclaré pour un projet : `~/.claude.json` (tous les projets ou ce projet) ou `.mcp.json`. */
export interface McpServer {
  name: string;
  source: "user" | "local" | "project";
}

export interface ProjectInfo {
  /** Nom du dossier encodé dans ~/.claude/projects (clé stable). */
  key: string;
  path: string | null;
  exists: boolean;
  isTemp: boolean;
  /** Entrée fixe « Hors projet » : toujours présente, une seule fois, en tête de liste. */
  noProject: boolean;
  lastActivity: string | null;
  /** Triées de la plus récente à la plus ancienne. */
  sessions: SessionInfo[];
}

export interface ScanResult {
  projects: ProjectInfo[];
  terminal: string;
  claudeRoot: string;
  appDir: string;
  /** Config modifiée par ce scan (conversations disparues, projet désarchivé…), sinon absente. */
  config: Config | null;
}

export interface Category {
  id: string;
  name: string;
  color: string | null;
  projectKeys: string[];
}

interface ProjectPrefs {
  displayName?: string | null;
  color?: string | null;
  path?: string | null;
  /** Sections du projet, dans l'ordre d'affichage (absent dans un vieux fichier). */
  sections?: Section[];
  /** Projet archivé : masqué de la barre latérale, ses conversations sont dans les archives. */
  archived?: ProjectArchive | null;
  /** « Ne plus demander pour ce projet » : pas de fenêtre proposant un worktree (règle « worktree »). */
  noWorktreeOffer?: boolean;
  /** Gestionnaire de versions choisi (absent : détection automatique, voir vcs/mod.rs). */
  vcs?: VcsKind | null;
  /** Futurs prompts (liste « À lancer »), dans l'ordre d'affichage (voir src/pendingPrompts.ts). */
  pendingPrompts?: PendingPrompt[];
  /** Outils de diff externes, dans l'ordre : le premier motif qui correspond l'emporte (voir config.rs). */
  externalDiffTools?: ExternalDiffTool[];
  /** Module Chantier : section de chaque lot, conversations de chaque ticket (voir src/modules/chantier/). */
  chantier?: ProjectBoard;
  /** Vérifications de fin de tour (absent : coupées, voir src/checks.ts). */
  checks?: ProjectChecks;
}

export interface ProjectChecks {
  enabled: boolean;
  items: ProjectCheck[];
  /** « Ignorer » sur la liste proposée : plus rien n'est proposé pour ce projet. */
  dismissed?: boolean;
  /** Écarts refusés (`CheckDrift.key`) : pas reproposés tant qu'ils ne changent pas. */
  refused?: string[];
  /** Correction automatique (absent : coupée, voir src/autoFix.ts). */
  autoFix?: boolean;
  /** Envois au plus, de 1 à 5 (absent : 2). */
  autoFixMax?: number;
}

/** Commande lancée par l'app à la fin d'un tour qui a modifié un fichier correspondant. */
export interface ProjectCheck {
  command: string;
  /** Dossier relatif à la racine du projet (vide : la racine). */
  dir: string;
  /** Globs sur le chemin relatif à la racine. */
  patterns: string[];
  /** Sans validation de l'utilisateur, jamais lancée. */
  validated: boolean;
  /** Scripts npm qu'elle lance (nom → texte), tels que validés : s'ils changent, elle est suspendue. */
  scripts?: Record<string, string>;
}

/** `changed` : script modifié ; `gone` : introuvable ; `broken` : n'a pas pu démarrer. */
type CheckDriftKind = "new" | "changed" | "gone" | "broken";

/** Écart entre les vérifications d'un projet et ce qu'il contient (voir src-tauri/src/checks/drift.rs). */
export interface CheckDrift {
  kind: CheckDriftKind;
  key: string;
  /** Vérification de la liste (null : nouvelle). */
  before: ProjectCheck | null;
  /** Commande proposée à sa place (null : pas de remplacement probable). */
  after: ProjectCheck | null;
}

/** Pourquoi une vérification validée n'est plus lancée. */
export interface CheckSuspension {
  kind: Exclude<CheckDriftKind, "new">;
  /** Scripts d'aujourd'hui. */
  scripts: Record<string, string>;
}

export type TurnCheckState = "pending" | "running" | "passed" | "failed" | "timedOut" | "notRunnable" | "cancelled";

export interface TurnCheckResult {
  command: string;
  dir: string;
  state: TurnCheckState;
  code: number | null;
  /** Fin de la sortie d'un échec. */
  output: string;
}

/** Vérifications d'un tour (voir src-tauri/src/checks/mod.rs). */
export interface TurnChecks {
  sessionId: string;
  at: number;
  /** `waiting` : une autre conversation vérifie le même dossier. */
  state: "waiting" | "running" | "passed" | "failed" | "cancelled";
  results: TurnCheckResult[];
  /** Une commande à lancer a été suspendue entre-temps, ou un échec envoyé à Claude n'a pas pu être relancé. */
  missed?: boolean;
}

/** Tour fini sans vérification à lancer, même coupées (évènement `turn-unchecked`). */
export interface TurnUnchecked {
  sessionId: string;
  at: number;
  /** L'agent a modifié au moins un fichier pendant ce tour, ou on ne le sait pas. */
  changed: boolean;
}

/** Outil de diff externe : glob sur le chemin relatif → commande avec `{old}` et `{new}`. */
export interface ExternalDiffTool {
  pattern: string;
  /** Commande lancée. Si elle lance UnrealEditor, l'éditeur ouvert est essayé d'abord (ADR 0007). */
  command: string;
}

/** Un prompt préparé à l'avance dans un projet, lancé à la main dans une nouvelle conversation. */
export interface PendingPrompt {
  id: string;
  text: string;
  /** Nom donné à la conversation lancée (`claude --name`), par exemple celui d'un ticket. */
  name?: string;
  /** Ticket du Chantier d'où vient ce prompt (module Chantier). */
  chantier?: TicketRef;
}

/** Gestionnaire de versions d'un projet (voir src-tauri/src/vcs/mod.rs). */
export type VcsKind = "git" | "p4" | "none";

/** Dépôt détecté pour un dossier. `root` : racine git, ou dossier du projet en p4. */
export interface VcsRepo {
  kind: VcsKind;
  root: string;
  client?: string;
  user?: string;
}

export type VcsStatus = "modified" | "added" | "deleted";

/** Un fichier de la changelist cible, avec son diff unifié (absent pour un binaire). */
export interface VcsFileDiff {
  path: string;
  status: VcsStatus;
  binary: boolean;
  diff?: string;
  /** Diff à afficher quand il diffère du brut (blancs ignorés, fichier entier). */
  view?: string;
  /** Seuls des blancs ont changé (renseigné quand ils sont ignorés). */
  wsOnly: boolean;
  /** Fichier modifié qu'un outil de diff externe du projet sait ouvrir (voir `vcsOpenExternalDiff`). */
  externalDiff: boolean;
  /** Replié d'office, et pourquoi : fichier de lock, code généré, blancs seuls (null : déplié). */
  folded: "lock" | "generated" | "whitespace" | null;
  /** Empreinte du diff, pour la case « Lu » (null pour un tour des Changements : pas de case). */
  fingerprint: string | null;
  /** Empreinte du diff lu par l'utilisateur (null : pas lu). Voir `readState` (src/changes.ts). */
  read: string | null;
}

/** Fichier changé par une conversation (voir src-tauri/src/changes.rs). `uncertain` : pas touché par ses outils d'édition. */
export interface ChangedFile extends VcsFileDiff {
  origin: "tools" | "uncertain";
}

export interface Changes {
  /** Dépôt où elle travaille (null : aucun tour suivi). Un fichier d'un autre dépôt a son chemin complet. */
  root: string | null;
  files: ChangedFile[];
  /** Autres dépôts où elle a travaillé, supprimés depuis. */
  gone: string[];
}

/** Raison d'un changement, retrouvée dans la conversation (voir src-tauri/src/changes_why.rs). */
export interface ChangeReason {
  /** Demande de l'utilisateur, ou résumé de passation (`handoff`). null : tour ouvert par l'app ou par une autre conversation. */
  request: { text: string; handoff: boolean } | null;
  /** Dernier texte de Claude avant la modification. null : aucun, ou modification par le shell. */
  said: string | null;
  /** `said` vient d'un sous-agent. */
  subagent: boolean;
  /** Passage de la conversation (null : inconnu). */
  place: { line: number; uuid: string | null } | null;
}

/** Bloc d'un diff qui a une raison. Première et dernière lignes retirées de l'ancien fichier, et ajoutées au nouveau. */
export interface ChangeBlock {
  old: [number, number] | null;
  new: [number, number] | null;
  /** La plus récente d'abord, jamais vide. */
  reasons: ChangeReason[];
}

export interface ChangesStats {
  files: number;
  added: number;
  removed: number;
  /** Fichiers d'origine incertaine, parmi `files`. */
  uncertain: number;
}

export interface ChangesTurn {
  id: number;
  /** Millisecondes depuis 1970. */
  startedAt: number;
  endedAt: number | null;
  /** Début de la demande (null : tour ouvert sans message). */
  prompt: string | null;
  /** null : changements inconnus, `error` dit pourquoi. */
  stats: ChangesStats | null;
  error: string | null;
  /** Première et dernière lignes du `.jsonl` écrites par Claude pendant le tour (null : pas de réponse). */
  replyLines: [number, number] | null;
}

/** Changelist p4 en attente (`change` : numéro ou `default`). */
export interface VcsChangelist {
  change: string;
  description: string;
}

/** Fichier modifié sur le disque mais ouvert dans aucune changelist (p4). */
export interface VcsLooseFile {
  path: string;
  localPath: string;
  status: VcsStatus;
}

/** Terminal intégré ouvert, pour la règle « worktree » (voir worktrees.rs, `OpenConversation`). */
export interface OpenConversation {
  cwd: string;
  /** La conversation tourne dans un worktree (existant ou nouveau). */
  inWorktree: boolean;
  /** `claude` tourne dans le terminal. */
  running: boolean;
}

/** Archivage d'un projet entier (le dossier n'est pas touché). */
interface ProjectArchive {
  archivedAt: number;
  /** Conversations archivées avec le projet, restaurées avec lui. */
  sessionIds: string[];
}

/** Résultat de la restauration d'un projet archivé. */
interface RestoreProjectResult {
  config: Config;
  restored: number;
  /** Conversations restées dans les archives, avec la raison. */
  errors: string[];
}

/** Regroupement de conversations à l'intérieur d'un projet (voir src/sections.ts). */
export interface Section {
  id: string;
  name: string;
  /** Section qui contient celle-ci (absent : premier niveau). Profondeur illimitée. */
  parentId?: string | null;
  color: string | null;
  /** Conversations de la section ; une conversation archivée y reste. */
  conversationIds: string[];
  collapsed: boolean;
}

/** Préférences d'une conversation, conservées à l'archivage. */
export interface ConversationPrefs {
  color?: string | null;
  /** Suggestions ignorées, par clé de suggestion (voir src/suggestions.ts). */
  dismissedSuggestions?: Record<string, Dismissal>;
  /** « Garder éveillé » (menu de l'onglet) : jamais mise en veille (voir src/sleep.ts). */
  keepAwake?: boolean;
}

/** « Ignorer » sur une suggestion : masquée jusqu'à un palier plus élevé (voir suggestions.rs). */
interface Dismissal {
  level: number;
  /** Moment du clic (ms depuis 1970). */
  at: number;
}

/** Réglages du module Skills (voir src-tauri/src/config.rs et src/modules/skills/). */
export interface SkillSettings {
  /** Module activé (par défaut) : `/kill-and-check-skill`, rappel et fenêtre « Skills proposés ». */
  enabled: boolean;
  /** Fenêtre de comptage et intervalle minimal entre deux rappels, en jours. */
  windowDays: number;
  /** Occurrences dans la fenêtre pour proposer un skill. */
  threshold: number;
}

/** Demande repérée par une analyse de fin de conversation. */
interface SkillOccurrence {
  at: number;
  /** Dossier du projet (le parent pour un worktree). */
  project: string;
  sessionId: string;
  summary: string;
}

/** Proposition de skill en attente (voir GLOSSARY.md). */
export interface SkillProposal {
  id: string;
  name: string;
  description: string;
  status: "pending" | "refused" | "created";
  createdAt: number;
  occurrences: SkillOccurrence[];
  /** Occurrences dans la fenêtre. */
  count: number;
  /** Projet proposé pour un skill de projet (toutes les occurrences y sont), sinon null. */
  projectScope: string | null;
  /** Projet de l'occurrence la plus récente. */
  latestProject: string | null;
}

export interface SkillListing {
  /** Propositions en attente, les plus fréquentes d'abord. */
  proposals: SkillProposal[];
  /** Rappel dû : icône 💡 dans la barre des onglets. */
  due: boolean;
  threshold: number;
}

export interface SuggestionSettings {
  /** Règles coupées (identifiants de règle). */
  disabled: string[];
  /** Seuil de la règle « Contexte rempli », en pourcentage. */
  contextThreshold: number;
  /** Règle « Cache expiré » : remplissage du contexte (%) au-delà duquel une conversation au cache expiré propose un hand off. */
  cacheAlertPercent: number;
}

/** Lien d'un hand off, rangé sous l'identifiant de la parente (voir src/handoff.ts). */
interface HandoffLink {
  /** Conversation qui a pris le relais. */
  successorId: string;
  /** Moment du hand off (ms depuis 1970). */
  at: number;
}

/** Résumé de passation lu dans la parente, et premier message de la suite (voir handoff.rs). */
export interface HandoffSummary {
  summary: string;
  firstMessage: string;
}

/** Fin d'un hand off : configuration à jour, et erreur si la parente n'a pas pu être archivée. */
interface HandoffFinish {
  config: Config;
  archiveError: string | null;
}

/** Rôle d'une conversation dans un hub (voir GLOSSARY.md, « Hubs », et src/hubs.ts). */
export type HubRole = "coordinateur" | "executant" | "pair";

/** Une conversation rangée dans un hub. */
export interface HubMember {
  conversationId: string;
  role: HubRole;
}

/** Archivage d'un hub : conversations archivées avec lui, restaurées avec lui. */
interface HubArchive {
  archivedAt: number;
  sessionIds: string[];
}

/** Regroupement de conversations, éventuellement de projets différents (géré par le backend, voir hubs.rs). */
export interface Hub {
  id: string;
  name: string;
  color: string | null;
  /** Dans l'ordre d'ajout ; au plus un coordinateur ; une conversation est dans un hub au plus. */
  members: HubMember[];
  /** Création (ms depuis 1970). */
  createdAt: number;
  /** Hub archivé : masqué de la barre latérale, ses conversations sont dans les archives. */
  archived: HubArchive | null;
}

/** Hub créé : configuration à jour et identifiant du nouveau hub. */
interface HubCreated {
  config: Config;
  hubId: string;
}

/** Bilan de la mise à la Corbeille automatique des archives anciennes, faite par le backend
 *  (voir src-tauri/src/archive_purge.rs), depuis le dernier bilan pris. */
interface PurgeReport {
  /** Configuration à jour, `null` si rien n'a changé. */
  config: Config | null;
  trashed: number;
  /** Projets et hubs archivés oubliés. */
  forgotten: number;
  days: number;
  /** Chacune signalée une seule fois. */
  errors: string[];
  /** Échec de l'enregistrement de la configuration. */
  failure: string | null;
}

export interface ArchiveEntry {
  sessionId: string;
  projectKey: string;
  projectPath: string | null;
  title: string;
  messageCount: number;
  updatedAt: string | null;
  archivedAt: number;
  originalFile: string;
  originalDir: string | null;
  archivedFile: string;
  archivedDir: string | null;
}

export interface Config {
  version: number;
  categories: Category[];
  projects: Record<string, ProjectPrefs>;
  /** Préférences par identifiant de conversation. */
  conversations: Record<string, ConversationPrefs>;
  archives: ArchiveEntry[];
  showTempProjects: boolean;
  /** Onglets des conversations ouvertes regroupés par hub ou par projet. */
  groupTabs: boolean;
  /** Onglets rouverts au démarrage (voir src/openTabs.ts). */
  reopenTabs: boolean;
  /** Onglets inactifs mis en veille (`claude` arrêté, relancé au retour). */
  sleepIdleTabs: boolean;
  /** Minutes d'inactivité avant la mise en veille. */
  sleepIdleMinutes: number;
  /** Archives anciennes mises à la Corbeille automatiquement (voir src/archivePurge.ts). */
  archiveAutoTrash: boolean;
  /** Jours dans les archives avant la Corbeille. */
  archiveTrashDays: number;
  /** Notifications système (voir src/notifications.ts). */
  notificationsEnabled: boolean;
  notifyTurnEnd: boolean;
  notifyActionRequired: boolean;
  /** Raisonnement de Claude affiché (replié) dans la conversation. */
  showThinking: boolean;
  /** Demandes de permission en carte dans la conversation (ADR 0008). */
  permissionCards: boolean;
  /** Taille du texte du terminal intégré, en pixels (voir src/terminalFont.ts). */
  terminalFontSize: number;
  suggestions: SuggestionSettings;
  /** Hand off : suite de chaque parente, par identifiant de la parente. Géré par le backend. */
  handoffLinks: Record<string, HandoffLink>;
  /** Consigne du résumé de passation choisie dans les réglages (null : texte par défaut). */
  handoffPrompt: string | null;
  /** Résumé de passation relu par l'utilisateur avant la création de la suite. */
  handoffReview: boolean;
  /** Hubs, dans l'ordre d'affichage. Gérés par le backend : commandes `hub*`. */
  hubs: Hub[];
  /** Langue de l'interface (code BCP 47) ; null : celle du système si elle est intégrée (anglais), sinon le français (voir `resolveLanguage` dans src/i18n/index.ts). */
  language: string | null;
  modules: Modules;
}

/** Réglages du module Review propres à un projet (voir src-tauri/src/review/mod.rs). */
export interface ReviewProjectSettings {
  pitchAddition?: string | null;
  model?: string | null;
  /** Commande de vérification lancée par l'app avant chaque message au reviewer. */
  checkCommand?: string | null;
}

/** Niveaux de `claude --effort`. */
export type ReviewEffort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ReviewSettings {
  enabled: boolean;
  /** Pitch de base (null : pitch par défaut). */
  basePitch?: string | null;
  maxIterations: number;
  /** Modèle du reviewer (null : modèle par défaut du reviewer, voir `reviewDefaultModel`). */
  model?: string | null;
  /** Effort du reviewer (null : celui de Claude Code). */
  effort?: ReviewEffort | null;
  projects: Record<string, ReviewProjectSettings>;
}

interface Modules {
  review: ReviewSettings;
  skills: SkillSettings;
  chantier: ChantierSettings;
  scheduledTasks: ScheduledTasksSettings;
}

/** État git gardé pendant une exécution, rendu tel quel au backend (voir `GitState` dans scheduled_tasks.rs). */
export interface GitState {
  repo: string;
  head: string | null;
  files: Record<string, string>;
  untracked: string[];
}

/** Ce que la consigne d'une exécution *Nettoyer sur place* doit savoir (voir `CleanSetup` dans scheduled_tasks.rs). */
export interface CleanSetup {
  /** Exécutable de l'app, dont la sous-commande `trash` met à la Corbeille ou échoue. */
  exe: string;
  /** Dossiers des conversations du projet et de ses worktrees. */
  dataDirs: string[];
  /** Conversations ouvertes dans n'importe quel terminal, y compris hors de l'app. */
  open: string[];
}

/** Worktree d'une exécution *Modifier le code*, rendu tel quel au backend (voir src-tauri/src/vcs/worktree.rs). */
export interface TaskWorktree {
  name: string;
  /** Racine du dépôt principal. */
  repo: string;
  path: string;
  /** Dossier de la conversation : celui du projet dans le worktree. */
  cwd: string;
  branch: string;
  /** Commit de départ (hash complet). */
  base: string;
  /** Branche du dépôt principal au départ ; null : HEAD détachée. */
  baseBranch: string | null;
}

/** Réglages du module Tâches planifiées (voir src-tauri/src/scheduled_tasks.rs et src/modules/scheduledTasks/). */
interface ScheduledTasksSettings {
  /** Module activé (désactivé par défaut). */
  enabled: boolean;
}

/** Réglages du module Chantier (voir src-tauri/src/chantier.rs et src/modules/chantier/). */
export interface ChantierSettings {
  /** Module activé (désactivé par défaut) : vue Chantier et ses points d'entrée. */
  enabled: boolean;
  /** Modèle du premier message d'un ticket lancé (null ou absent : modèle par défaut, voir launch.ts). */
  template?: string | null;
  /** Options par défaut d'une nouvelle file de tickets (voir queue.ts). */
  queue?: Partial<QueueOptions> | null;
}

/** Options d'une file de tickets du Chantier (voir src/modules/chantier/queue.ts). */
export interface QueueOptions {
  /** Un commit par ticket réussi (git). */
  commit: boolean;
  /** Ne pas lancer les tickets `ready-for-human`. */
  skipHuman: boolean;
  /** Reprendre la conversation quand la limite d'utilisation est remise à zéro. */
  resumeAfterLimit: boolean;
  /** Pas à pas : la file se met en pause après chaque ticket réussi (absent : non). */
  stepByStep?: boolean;
  /**
   * Review avant le commit : null (ou absente) : aucune ; `agent` null : reviewer de base ;
   * sinon nom du reviewer spécialisé. Ignorée sans module Review ni gestion de versions.
   */
  review?: QueueReview | null;
}

/** Reviewer d'une file de tickets (`agent` null : reviewer de base). */
export interface QueueReview {
  agent: string | null;
}

/** Données du Chantier propres à un projet (`ProjectPrefs.chantier`). */
interface ProjectBoard {
  /** Section des conversations lancées depuis un lot : dossier du lot → identifiant de section. */
  sections?: Record<string, string>;
  /** Conversations lancées pour chaque ticket (chemin relatif), de la plus ancienne à la dernière (voir links.ts). */
  conversations?: Record<string, string[]>;
}

/** Ticket d'où vient un futur prompt : son lancement range la conversation dans la section du lot. */
interface TicketRef {
  /** Dossier du lot sous `.scratch/`. */
  lot: string;
  /** Titre du lot : nom de la section créée pour lui. */
  lotTitle: string;
  /** Chemin relatif du ticket. */
  ticket: string;
}

/** Groupe d'un ticket du Chantier, tiré de sa ligne `Status:`. */
export type TicketGroup = "todo" | "inProgress" | "done" | "wontfix";

/** Dossier de `.scratch/` qui n'est pas un lot (ni spec ni ticket), proposé au nettoyage. */
export interface Stray {
  /** Nom du dossier sous `.scratch/`. */
  dir: string;
  /** Ses fichiers, chemins relatifs au dossier, triés. */
  files: string[];
}

/** Convention d'en-tête des tickets dans le projet (ADR 0011, voir src-tauri/src/chantier_convention.rs). */
export interface TicketConvention {
  /** Fichier où elle est (ou serait) écrite, relatif au projet. */
  path: string;
  state: "missing" | "outdated" | "current";
}

/** Ticket du Chantier : `.scratch/<lot>/issues/NN-<slug>.md` (voir src-tauri/src/chantier.rs). */
export interface Ticket {
  number: number;
  title: string;
  /** Chemin relatif au projet, avec des `/`. */
  path: string;
  /** Valeur brute de la ligne `Status:` (null : pas de ligne). */
  status: string | null;
  /** Statut hors de la liste connue (à afficher brut, en petit). */
  unknownStatus: boolean;
  group: TicketGroup;
  /** Numéros cités par `Blocked by:` qui existent dans le lot, triés. */
  blockedBy: number[];
  /** Un ticket cité n'est ni fait ni `wontfix`. */
  blocked: boolean;
}

/** Lot du Chantier : un dossier `.scratch/<dir>/`. */
export interface Lot {
  dir: string;
  kind: "phase" | "feature";
  title: string;
  /** Chemin relatif au projet de `spec.md` (null : pas de spec). */
  spec: string | null;
  /** Tickets triés par numéro. */
  tickets: Ticket[];
}

/** Où en est une review (voir src-tauri/src/review/state.rs). */
type ReviewPhase = "loop" | "diff" | "approved" | "cancelled";
/** Pourquoi la boucle automatique s'est arrêtée. */
export type ReviewStopReason = "approved" | "maxIterations" | "interrupted" | "invalidVerdict" | "reviewerStart" | "authorTurn" | "failed";
/** Émetteur d'un message de fil. */
export type ReviewSpeaker = "reviewer" | "author" | "user";
type ReviewThreadStatus = "open" | "resolved" | "obsolete";
/** Gravité d'une remarque du reviewer. */
export type ReviewSeverity = "blocking" | "suggestion" | "nit";

interface ReviewThreadMessage {
  speaker: ReviewSpeaker;
  text: string;
  at: number;
}

/** Fil de commentaire : `rN` (reviewer) ou `cN` (utilisateur). */
export interface ReviewThread {
  id: string;
  file: string;
  /** Plage de lignes du nouveau fichier, ou null : le fichier entier. */
  lines: [number, number] | null;
  severity: ReviewSeverity | null;
  status: ReviewThreadStatus;
  resolutionProposed: boolean;
  messages: ReviewThreadMessage[];
  pendingForAuthor: boolean;
  pendingForReviewer: boolean;
  /** Texte des lignes commentées à la création (ré-ancrage). */
  anchor?: string[];
  /** Ouvert par « Pourquoi ? » : son premier message est la question toute faite. */
  question?: boolean;
}

/** Reviewer spécialisé : un agent de Claude Code (`.claude/agents/<nom>.md`). */
export interface ReviewerAgent {
  /** `name:` de l'en-tête, à défaut le nom du fichier. */
  name: string;
  description: string;
  /** `model:` de l'agent ; null : modèle des réglages Review. */
  model: string | null;
  location: "project" | "personal";
  path: string;
  /** Agent personnel masqué par un agent du projet de même nom (absent du menu). */
  masked: boolean;
  /** Fichier inutilisable (absent du menu). */
  error: "unreadable" | "missingHeader" | "invalidHeader" | null;
}

/** Champs d'un reviewer dans l'éditeur (le reste du fichier est conservé tel quel). */
export interface ReviewerAgentFields {
  name: string;
  description: string;
  /** null : pas de ligne `model:`, modèle des réglages Review. */
  model: string | null;
  /** Corps du fichier (fins de ligne `\n`). */
  prompt: string;
}

/** Fichier d'agent ouvert dans l'éditeur ; `fingerprint` est à renvoyer pour enregistrer. */
interface OpenedReviewerAgent {
  path: string;
  fields: ReviewerAgentFields;
  fingerprint: string;
}

/** Commandes p4 passées par l'app sur un fichier d'agent (changelist par défaut). */
export interface ReviewerAgentVcs {
  actions: { verb: "edit" | "add" | "move" | "delete" | "revert"; path: string }[];
  /** Erreur p4 après l'écriture (fichier écrit mais pas ajouté), texte brut. */
  error: string | null;
}

/** Reviewer proposé dans le menu de `/pair-review`. */
export function reviewerAgentUsable(a: ReviewerAgent): boolean {
  return !a.masked && a.error === null;
}

export interface Review {
  authorId: string;
  reviewerId: string;
  cwd: string;
  projectKey: string;
  /** Reviewer spécialisé (`/pair-review <nom>`) ; null ou absent : pitch de base. */
  agent?: string | null;
  /** Changelist p4 relue (null en git). */
  change: string | null;
  /**
   * Review de la file du Chantier : en git, seulement les changements non commités ; pas de
   * fenêtre de diff en fin de boucle, pas d'« Approuver ». Absent : `/pair-review`.
   */
  queue?: boolean;
  /**
   * Ticket du Chantier en p4 : true, seul son travail est relu (pas d'« Approuver ») ; false,
   * toute la changelist de son lot. Absent : ne s'applique pas.
   */
  ticketOnly?: boolean;
  phase: ReviewPhase;
  stopReason: ReviewStopReason | null;
  iteration: number;
  maxIterations: number;
  threads: ReviewThread[];
  nextRemark: number;
  nextComment: number;
  /** Numéro du dernier instantané du diff envoyé au reviewer. */
  snapshot: number;
  /** Instantané approuvé par le reviewer (null : pas d'approbation, ou le reviewer est repassé). */
  approvedSnapshot: number | null;
  commitMessage: string | null;
  startedAt: number;
  updatedAt: number;
}

/** Coût d'une review : jetons du reviewer et de l'auteur depuis `/pair-review`. */
export interface ReviewCost {
  reviewer: Tokens;
  author: Tokens;
  /** Passages du reviewer dans la boucle en cours (ou la dernière) ; 0 s'il n'a pas répondu. */
  iterations: number;
}

/** Lecture du tour du reviewer. */
export type ReviewerTurn =
  | { kind: "noReply" }
  | { kind: "invalid" }
  | { kind: "verdict"; approved: boolean; open: number; review: Review };

/** Langue traduite enregistrée (voir languages.rs). */
export interface LanguageInfo {
  code: string;
  /** Nom dans la langue elle-même (« English »). */
  name: string;
}

/** Extrait d'un message découpé autour du mot trouvé. */
interface SearchExcerpt {
  before: string;
  matched: string;
  after: string;
}

/** Un message qui contient la recherche. */
export interface SearchHit {
  role: "user" | "assistant";
  /** Numéro de la ligne dans le .jsonl (à partir de 0). */
  line: number;
  /** Identifiant de la ligne (plus stable que son numéro). */
  uuid: string | null;
  excerpt: SearchExcerpt;
}

/** Une conversation qui contient la recherche. */
export interface SessionHits {
  projectKey: string;
  projectPath: string | null;
  sessionId: string;
  title: string;
  updatedAt: string | null;
  archived: boolean;
  /** Nombre de messages trouvés (seuls les premiers ont un extrait). */
  matchCount: number;
  hits: SearchHit[];
}

export interface SearchResult {
  /** De la plus récente à la plus ancienne. */
  sessions: SessionHits[];
  truncated: boolean;
  /** Interrompue par une recherche plus récente : à ignorer. */
  cancelled: boolean;
  elapsedMs: number;
}

/** Une fenêtre de limite d'utilisation du forfait (voir src-tauri/src/limits.rs). */
export interface LimitWindow {
  /** Part consommée, de 0 à 100. */
  usedPercentage: number;
  /** Remise à zéro, en secondes depuis 1970. */
  resetsAt: number;
}

/** Limites d'utilisation (fenêtre de 5 h, fenêtre hebdomadaire), relevées par la ligne d'état. */
export interface UsageLimits {
  fiveHour: LimitWindow | null;
  sevenDay: LimitWindow | null;
  /** Dernière mise à jour (ms depuis 1970). */
  at: number;
}

/** Jetons d'une ou plusieurs réponses (voir src-tauri/src/usage.rs). */
export interface Tokens {
  input: number;
  cacheWrite: number;
  cacheRead: number;
  output: number;
}

/** Jetons d'un jour ; `subagents` est la part des sous-agents. */
export interface DayUsage {
  tokens: Tokens;
  subagents: Tokens;
}

/** Jetons d'une conversation sur la période (sous-agents compris), avec le détail par modèle. */
export interface ConversationUsage {
  sessionId: string;
  projectKey: string;
  projectPath: string | null;
  title: string;
  archived: boolean;
  tokens: Tokens;
  subagents: Tokens;
  models: { model: string; tokens: Tokens }[];
}

/** Tableau de bord d'usage : un jour par début demandé, conversations (la plus consommatrice d'abord). */
export interface UsageReport {
  days: DayUsage[];
  conversations: ConversationUsage[];
  filesRead: number;
  elapsedMs: number;
}

/** Évènement émis quand `limits.json` change (charge utile : UsageLimits). */
export const EVT_USAGE_LIMITS = "usage-limits";

/** Code de l'erreur renvoyée quand une session a été modifiée il y a peu (peut-être ouverte). */
export const ERR_ACTIVE = "actions.sessionActive";

/** Erreur codée par le backend (`{"uiError":"pty.notFound","params":{…}}`), ou null. */
function parseUiError(e: unknown): { uiError: string; params?: Vars } | null {
  const raw = typeof e === "string" ? e : e instanceof Error ? e.message : "";
  if (!raw.startsWith('{"uiError"')) return null;
  try {
    return JSON.parse(raw) as { uiError: string; params?: Vars };
  } catch {
    return null;
  }
}

/** L'erreur est l'erreur codée `code` du backend. */
export const isUiError = (e: unknown, code: string) => parseUiError(e)?.uiError === code;

/**
 * Lecture de `config.json` en échec (voir `LoadIssue`, src-tauri/src/config.rs). `setAside` : fichier
 * copié dans `copy` ; `recovered` : lu quand même, des caractères ont été remplacés. `blocked` :
 * ni lu ni copié, rien n'est enregistré.
 */
export type ConfigIssue = { kind: "setAside"; copy: string; recovered: boolean } | { kind: "blocked"; detail: string };

export const api = {
  scan: () => invoke<ScanResult>("scan").then(localizeScan),
  searchSessions: (projectKey: string, query: string) =>
    invoke<string[]>("search_sessions", { projectKey, query }),
  searchAll: (query: string) => invoke<SearchResult>("search_all", { query }),
  getConfig: () => invoke<Config>("get_config"),
  /** Problème rencontré à la lecture de la configuration (null : aucun). */
  configIssue: () => invoke<ConfigIssue | null>("config_issue"),
  /** Relit une configuration `blocked` et la renvoie ; erreur si elle est toujours illisible. */
  configRetry: () => invoke<Config>("config_retry"),
  /** Journal du dernier plantage de l'app, donné une seule fois (null : rien à signaler). */
  crashLogTake: () => invoke<string | null>("crash_log_take"),
  crashLogOpen: (name: string) => invoke<void>("crash_log_open", { name }),
  /** `cfg` : `base` (dernière config reçue du backend) modifiée ; seuls les champs changés sont appliqués. */
  saveConfig: (base: Config, cfg: Config) => invoke<Config>("save_config", { base, cfg }),
  /** `language` : langue des réponses de Claude dans ce projet (null = inchangée). */
  addProject: (path: string, language: string | null) => invoke<string>("add_project", { path, language }),
  /** Langue des réponses de Claude dans le projet (`.claude/settings.local.json`) ; null : non réglée. */
  projectLanguage: (path: string) => invoke<string | null>("project_language", { path }),
  /** Fixe la langue des réponses de Claude dans le projet ; null : la retire. */
  setProjectLanguage: (path: string, language: string | null) => invoke<void>("set_project_language", { path, language }),
  launchClaude: (path: string, sessionId?: string) =>
    invoke<void>("launch_claude", { path, sessionId: sessionId ?? null }),
  openFolder: (path: string) => invoke<void>("open_folder", { path }),
  /** Skills trouvés sur disque pour l'écran Skills (`cwd` null : personnels et plugins seulement). */
  skillFiles: (cwd: string | null) => invoke<SkillFile[]>("skill_files", { cwd }),
  /** Contenu d'un skill de cette liste, sans son en-tête ; tout autre chemin est refusé. */
  skillFileRead: (cwd: string | null, path: string) => invoke<string>("skill_file_read", { cwd, path }),
  /** Ouvre un skill de cette liste avec l'application par défaut. */
  skillFileOpen: (cwd: string | null, path: string) => invoke<void>("skill_file_open", { cwd, path }),
  /** Le dossier est-il la racine d'un dépôt git (option « Dans un nouveau worktree ») ? */
  isGitRepo: (path: string) => invoke<boolean>("is_git_repo", { path }),
  /** Serveurs MCP déclarés pour le projet `path` (lecture seule, infobulle du poids de départ). */
  mcpServers: (path: string) => invoke<McpServer[]>("mcp_servers", { path }),
  /**
   * Création d'une conversation dans `path` : nombre de conversations qui y tournent déjà si
   * l'app doit proposer un worktree (dépôt git, au moins deux hors worktree), sinon null.
   */
  worktreeOffer: (path: string, open: OpenConversation[]) => invoke<number | null>("worktree_offer", { path, open }),
  /** Pitch de base du reviewer par défaut (module Review). */
  reviewDefaultPitch: () => invoke<string>("review_default_pitch"),
  /** Modèle du reviewer par défaut (sans réglage). */
  reviewDefaultModel: () => invoke<string>("review_default_model"),
  /**
   * Reviewers spécialisés possibles pour une conversation dans `cwd` : agents personnels puis
   * du projet, y compris les masqués et ceux en erreur (voir `reviewerAgentUsable`).
   */
  listReviewerAgents: (cwd: string | null) => invoke<ReviewerAgent[]>("list_reviewer_agents", { cwd }),
  readReviewerAgent: (path: string) => invoke<OpenedReviewerAgent>("read_reviewer_agent", { path }),
  /**
   * Crée (`originalPath` null) ou modifie un reviewer ; refusé (`review.agentChanged`) si le
   * fichier a changé depuis `fingerprint`. Renommer change le fichier.
   */
  saveReviewerAgent: (
    location: ReviewerAgent["location"],
    cwd: string | null,
    originalPath: string | null,
    fields: ReviewerAgentFields,
    fingerprint: string | null,
  ) =>
    invoke<{ path: string; fingerprint: string; vcs: ReviewerAgentVcs }>("save_reviewer_agent", { location, cwd, originalPath, fields, fingerprint }),
  deleteReviewerAgent: (path: string, fingerprint: string) => invoke<ReviewerAgentVcs>("delete_reviewer_agent", { path, fingerprint }),
  /** Ouvre un fichier d'agent dans l'application par défaut du système. */
  openReviewerAgent: (path: string) => invoke<void>("open_reviewer_agent", { path }),
  /**
   * `/pair-review [agent]` : prépare une review ; le reviewer `reviewerId` est lancé ensuite.
   * `agent` : reviewer spécialisé, refusé (`review.unknownAgent`) s'il n'est pas utilisable.
   * `queue` : review de la file du Chantier (voir `Review.queue`).
   */
  reviewStart: (authorId: string, reviewerId: string, cwd: string, projectKey: string, agent: string | null, queue = false) =>
    invoke<{ review: Review; config: Config }>("review_start", { authorId, reviewerId, cwd, projectKey, agent, queue }),
  /** Premier message au reviewer ; lance d'abord la commande de vérification du projet, s'il en a une. */
  reviewFirstMessage: (authorId: string) => invoke<string>("review_first_message", { authorId }),
  /** Arrête la vérification en cours (« Interrompre »). */
  reviewCancelCheck: (authorId: string) => invoke<void>("review_cancel_check", { authorId }),
  /** Vérifications de fin de tour à afficher (page rechargée) ; ensuite, évènement `turn-checks-changed`. */
  turnChecksList: () => invoke<TurnChecks[]>("turn_checks_list"),
  turnChecksCancel: (sessionId: string) => invoke<void>("turn_checks_cancel", { sessionId }),
  /** Ferme le résultat affiché. `sent` : ses erreurs ont été envoyées à Claude, à relancer après sa correction. */
  turnChecksDismiss: (sessionId: string, sent = false) => invoke<void>("turn_checks_dismiss", { sessionId, sent }),
  /** Pour chaque vérification, pourquoi elle est suspendue (null : elle ne l'est pas). `project` : son dossier. */
  checksSuspensions: (project: string, items: ProjectCheck[]) => invoke<(CheckSuspension | null)[]>("checks_suspensions", { project, items }),
  /** Validation d'une commande : scripts à retenir avec elle ; lève sa suspension si elle n'avait pas pu démarrer. */
  checksRetain: (project: string, command: string, dir: string) => invoke<Record<string, string>>("checks_retain", { project, command, dir }),
  /** Les écarts proposés dans cette conversation ont reçu une réponse. */
  checksAnswered: (sessionId: string) => invoke<void>("checks_answered", { sessionId }),
  checksSearchPrompt: () => invoke<string>("checks_search_prompt"),
  /** Réponse de Claude lue et proposée : nombre de commandes (null : absente ou illisible). */
  checksSearchResult: (sessionId: string, project: string) => invoke<number | null>("checks_search_result", { sessionId, project }),
  /** Fichiers dont le diff a changé depuis l'approbation du reviewer. */
  reviewChangedSinceApproval: (authorId: string, files: { path: string; diff?: string | null }[]) =>
    invoke<string[]>("review_changed_since_approval", { authorId, files }),
  reviewGet: (authorId: string) => invoke<Review | null>("review_get", { authorId }),
  reviewList: () => invoke<Review[]>("review_list"),
  reviewReviewerTurn: (authorId: string, prompt: string) => invoke<ReviewerTurn>("review_reviewer_turn", { authorId, prompt }),
  reviewReformatMessage: () => invoke<string>("review_reformat_message"),
  reviewAuthorMessage: (authorId: string) => invoke<string | null>("review_author_message", { authorId }),
  reviewAuthorTurn: (authorId: string, prompt: string) => invoke<boolean>("review_author_turn", { authorId, prompt }),
  reviewReviewerFollowup: (authorId: string) => invoke<string>("review_reviewer_followup", { authorId }),
  reviewStopLoop: (authorId: string, reason: ReviewStopReason) => invoke<Review>("review_stop_loop", { authorId, reason }),
  reviewCancel: (authorId: string) => invoke<Review>("review_cancel", { authorId }),
  reviewCost: (authorId: string) => invoke<ReviewCost>("review_cost", { authorId }),
  reviewSetChange: (authorId: string, change: string, ticketOnly = false) => invoke<Review>("review_set_change", { authorId, change, ticketOnly }),
  reviewSetCommitMessage: (authorId: string, message: string) => invoke<Review>("review_set_commit_message", { authorId, message }),
  reviewCommitRequest: (authorId: string) => invoke<string>("review_commit_request", { authorId }),
  /** Lit la réponse de l'auteur à la demande de message de commit (null : pas encore écrite). */
  reviewCommitRead: (authorId: string, prompt: string) => invoke<Review | null>("review_commit_read", { authorId, prompt }),
  /** Nouveau commentaire de l'utilisateur ; `lines` : lignes du nouveau fichier (null : fichier entier). */
  reviewAddComment: (authorId: string, file: string, lines: [number, number] | null, text: string) =>
    invoke<{ review: Review; threadId: string }>("review_add_comment", { authorId, file, lines, text }),
  reviewReply: (authorId: string, threadId: string, text: string) => invoke<Review>("review_reply", { authorId, threadId, text }),
  reviewThreadPrompt: (authorId: string, threadId: string) => invoke<string>("review_thread_prompt", { authorId, threadId }),
  reviewThreadReplyRead: (authorId: string, threadId: string, prompt: string) =>
    invoke<boolean>("review_thread_reply_read", { authorId, threadId, prompt }),
  reviewSetResolved: (authorId: string, threadId: string, resolved: boolean) =>
    invoke<Review>("review_set_resolved", { authorId, threadId, resolved }),
  /** Ré-ancre les fils sur le code actuel ; `files` : chemins de la changelist cible. */
  reviewReanchor: (authorId: string, files: string[]) => invoke<Review>("review_reanchor", { authorId, files }),
  /** « Repasser par le reviewer » : renvoie le message de suite à taper au reviewer. */
  reviewResumeLoop: (authorId: string) => invoke<string>("review_resume_loop", { authorId }),
  /** « Approuver » : commit et push (git) ou submit (p4), puis clôt la review. */
  reviewApprove: (authorId: string, message: string) => invoke<{ review: Review; output: string }>("review_approve", { authorId, message }),
  reviewPushErrorPrompt: (authorId: string, output: string) => invoke<string>("review_push_error_prompt", { authorId, output }),
  /** Gestionnaire de versions de `path` (`refresh` : oublie les détections en cache). */
  vcsDetect: (path: string, refresh = false) => invoke<VcsRepo>("vcs_detect", { path, refresh }),
  /** Commit sans push de tout le travail du dossier (git) ; hash court, null s'il n'y avait rien à commiter. */
  vcsCommit: (path: string, message: string) => invoke<string | null>("vcs_commit", { path, message }),
  /**
   * Avant le premier message d'une conversation lancée pour un ticket du Chantier (p4, sans effet
   * sinon) : changelist partagée du lot, et photo des fichiers ouverts pour relire le ticket seul.
   * `previous` : conversation précédente du même ticket.
   */
  vcsPrepareTicket: (path: string, sessionId: string, lot: string, lotTitle: string, previous: string | null) =>
    invoke<void>("vcs_prepare_ticket", { path, sessionId, lot, lotTitle, previous }),
  /** Hand off (p4) : la suite continue dans la changelist de la parente. */
  vcsInheritChangelist: (parentId: string, successorId: string) => invoke<void>("vcs_inherit_changelist", { parentId, successorId }),
  /**
   * Fichiers de la changelist cible et leur diff ; `change` : changelist p4 (ignorée en git) ;
   * `authorId` : auteur de la review ; `ticketOnly` : seulement le travail de son ticket (p4).
   */
  vcsFiles: (path: string, change: string | null, authorId: string, ticketOnly: boolean, uncommitted: boolean, ignoreWs: boolean, full: string[]) =>
    invoke<VcsFileDiff[]>("vcs_files", { path, change, uncommitted, authorId, ticketOnly, ignoreWs, full }),
  /** Case « Lu » de `file` (chemin affiché) dans la review : empreinte du diff affiché, null pour décocher. */
  reviewSetRead: (authorId: string, file: string, fingerprint: string | null) => invoke<void>("review_set_read", { authorId, file, fingerprint }),
  vcsPendingChangelists: (path: string) => invoke<VcsChangelist[]>("vcs_pending_changelists", { path }),
  vcsOutOfChangelist: (path: string) => invoke<VcsLooseFile[]>("vcs_out_of_changelist", { path }),
  /** Ouvre des fichiers (chemins locaux) dans la changelist p4 `change`. */
  vcsAddToChangelist: (path: string, change: string, files: string[]) =>
    invoke<void>("vcs_add_to_changelist", { path, change, files }),
  /** « Ouvrir le diff » d'un fichier modifié avec l'outil externe du projet (`file` : relatif à la
   * racine). `sessionId` : conversation de l'auteur (ses fichiers « avant » sont vidés à la clôture).
   * Rend la main quand l'outil a démarré (~5 s au plus), ou en erreur s'il s'est arrêté en échec. */
  vcsOpenExternalDiff: (path: string, sessionId: string, file: string) =>
    invoke<void>("vcs_open_external_diff", { path, sessionId, file }),
  /** Changements d'une conversation : en entier (`turn` null) ou pendant un tour (git seulement). `path` : son dossier. */
  changesFiles: (sessionId: string, path: string, turn: number | null, ignoreWs: boolean, full: string[]) =>
    invoke<Changes>("changes_files", { sessionId, path, turn, ignoreWs, full }),
  /** Raisons des mêmes changements, par chemin de fichier. */
  changesReasons: (sessionId: string, path: string, turn: number | null) => invoke<Record<string, ChangeBlock[]>>("changes_reasons", { sessionId, path, turn }),
  /** Tours connus de la conversation, dans l'ordre. */
  changesTurns: (sessionId: string) => invoke<ChangesTurn[]>("changes_turns", { sessionId }),
  /** Comme `vcsOpenExternalDiff`, entre les deux versions qu'affichent les Changements. */
  changesOpenExternalDiff: (sessionId: string, path: string, turn: number | null, file: string) =>
    invoke<void>("changes_open_external_diff", { sessionId, path, turn, file }),
  /** Ajoute des fichiers (chemins locaux) à la changelist p4 de la conversation, créée au besoin. */
  changesAddToChangelist: (sessionId: string, path: string, files: string[]) =>
    invoke<void>("changes_add_to_changelist", { sessionId, path, files }),
  /** Case « Lu » de `file` (chemin complet) : empreinte du diff affiché, null pour décocher. */
  changesSetRead: (sessionId: string, file: string, fingerprint: string | null) => invoke<void>("changes_set_read", { sessionId, file, fingerprint }),
  /** Fils de commentaire des Changements (src/changeThreads.ts). `ReviewThread.file` y est un chemin complet. */
  changesThreads: (sessionId: string) => invoke<ReviewThread[]>("changes_threads", { sessionId }),
  /** Les fils suivent leurs lignes ; `files` : chemins complets des fichiers changés par toute la conversation. */
  changesReanchor: (sessionId: string, files: string[]) => invoke<ReviewThread[]>("changes_reanchor", { sessionId, files }),
  /** `lines` : plage commentée et son texte affiché (null : fichier entier) ; `question` : posée par « Pourquoi ? ». */
  changesAddComment: (sessionId: string, file: string, lines: { range: [number, number]; text: string[] } | null, text: string, question: boolean) =>
    invoke<{ threads: ReviewThread[]; threadId: string }>("changes_add_comment", { sessionId, file, lines, text, question }),
  changesReply: (sessionId: string, threadId: string, text: string) => invoke<void>("changes_reply", { sessionId, threadId, text }),
  changesSetResolved: (sessionId: string, threadId: string, resolved: boolean) => invoke<void>("changes_set_resolved", { sessionId, threadId, resolved }),
  changesThreadPrompt: (sessionId: string, threadId: string, cwd: string) => invoke<string>("changes_thread_prompt", { sessionId, threadId, cwd }),
  changesThreadReplyRead: (sessionId: string, threadId: string, cwd: string, prompt: string) =>
    invoke<boolean>("changes_thread_reply_read", { sessionId, threadId, cwd, prompt }),
  archiveSession: (projectKey: string, sessionId: string, force: boolean) =>
    invoke<Config>("archive_session", { projectKey, sessionId, force }),
  restoreArchive: (sessionId: string) => invoke<Config>("restore_archive", { sessionId }),
  /** Marque un projet comme archivé, une fois ses conversations archivées. */
  markProjectArchived: (projectKey: string, sessionIds: string[]) =>
    invoke<Config>("mark_project_archived", { projectKey, sessionIds }),
  /** Restaure un projet archivé et les conversations archivées avec lui. */
  restoreProject: (projectKey: string) => invoke<RestoreProjectResult>("restore_project", { projectKey }),
  /** Brouillon de la zone de saisie (voir src/drafts.ts). */
  draftRead: (sessionId: string) => invoke<SavedDraft | null>("draft_read", { sessionId }),
  draftWrite: (sessionId: string, draft: Draft) => invoke<void>("draft_write", { sessionId, draft }),
  trashSession: (projectKey: string, sessionId: string, force: boolean) =>
    invoke<void>("trash_session", { projectKey, sessionId, force }),
  trashArchive: (sessionId: string) => invoke<Config>("trash_archive", { sessionId }),
  archivePurgeReport: () => invoke<PurgeReport | null>("archive_purge_report"),
  /**
   * Erreur codée `ERR_ACTIVE` si la conversation a été modifiée il y a moins de 2 minutes par
   * un autre programme. `releasedAt` : fermeture (ms) du terminal intégré de l'app pour elle.
   */
  checkOpenElsewhere: (projectKey: string, sessionId: string, releasedAt: number | null) =>
    invoke<void>("check_open_elsewhere", { projectKey, sessionId, releasedAt }),
  /**
   * Hand off : réponse de la parente à la consigne du résumé de passation, lue dans son
   * `.jsonl`, et premier message de la suite (null : réponse vide ou introuvable).
   */
  handoffSummary: (sessionId: string, cwd: string | null, prompt: string, parentTitle: string) =>
    invoke<HandoffSummary | null>("handoff_summary", { sessionId, cwd, prompt, parentTitle }),
  /**
   * Hand off, dernière étape : section, couleur et lien pour la suite, archivage de la parente.
   * `projectKey` : dossier de stockage de la parente.
   */
  handoffFinish: (projectKey: string, parentId: string, successorId: string) =>
    invoke<HandoffFinish>("handoff_finish", { projectKey, parentId, successorId }),
  // Propositions de skills (voir src-tauri/src/skills.rs et src/modules/skills/).
  /** Question de l'analyse de fin de conversation pour une conversation de ce dossier. */
  skillsAnalysisPrompt: (sessionId: string, cwd: string) => invoke<string>("skills_analysis_prompt", { sessionId, cwd }),
  skillsShouldAnalyse: (sessionId: string, cwd: string) => invoke<boolean>("skills_should_analyse", { sessionId, cwd }),
  /** Lit la réponse à l'analyse et la rattache (false : pas encore de réponse lisible). */
  skillsRecord: (sessionId: string, cwd: string, prompt: string) => invoke<boolean>("skills_record", { sessionId, cwd, prompt }),
  /** Propositions en attente et rappel dû. */
  skillsList: () => invoke<SkillListing>("skills_list"),
  /** Ouverture de la fenêtre « Skills proposés ». */
  skillsMarkReviewed: () => invoke<void>("skills_mark_reviewed"),
  skillsSetStatus: (id: string, status: "refused" | "created") => invoke<void>("skills_set_status", { id, status }),
  /** Premier message de la conversation qui crée le skill (null : proposition disparue). */
  skillsCreationMessage: (id: string, projectScope: boolean) => invoke<string | null>("skills_creation_message", { id, projectScope }),
  // Chantier (voir src-tauri/src/chantier.rs et src/modules/chantier/).
  /** Lots du `.scratch/` d'un projet ; liste vide : module désactivé ou pas de chantier. */
  chantierRead: (project: string) => invoke<Lot[]>("chantier_read", { project }),
  /** Dossiers du `.scratch/` d'un projet qui ne sont pas des lots ; liste vide : module désactivé. */
  chantierStrays: (project: string) => invoke<Stray[]>("chantier_strays", { project }),
  /** Met à la Corbeille un dossier du `.scratch/` qui n'est pas un lot. */
  chantierTrashStray: (project: string, dir: string) => invoke<void>("chantier_trash_stray", { project, dir }),
  /** Convention d'en-tête des tickets dans le projet ; null : module désactivé. */
  chantierConventionCheck: (project: string) => invoke<TicketConvention | null>("chantier_convention_check", { project }),
  /** Installe ou met à jour la convention (p4 : fichier ouvert dans la changelist par défaut). */
  chantierConventionInstall: (project: string) => invoke<{ path: string; vcs: ReviewerAgentVcs }>("chantier_convention_install", { project }),
  /** Parmi ces dossiers de projet, ceux qui ont un chantier ; liste vide : module désactivé. */
  chantierProjects: (projects: string[]) => invoke<string[]>("chantier_projects", { projects }),
  /** Ouvre un fichier du chantier (spec ou ticket, chemin relatif au projet) avec l'application par défaut. */
  chantierOpen: (project: string, path: string) => invoke<void>("chantier_open", { project, path }),
  /** Une vue Chantier s'ouvre : `.scratch/` du projet surveillé, évènement `chantier-changed` (dossier du projet). */
  chantierWatch: (project: string) => invoke<void>("chantier_watch", { project }),
  /** La vue se ferme : surveillance arrêtée quand plus aucune vue ne la demande. */
  chantierUnwatch: (project: string) => invoke<void>("chantier_unwatch", { project }),
  /** Files de tickets enregistrées (`queues.json`, voir src/modules/chantier/queueStore.ts) ; null : aucune. */
  chantierQueuesLoad: () => invoke<unknown>("chantier_queues_load"),
  chantierQueuesSave: (queues: unknown) => invoke<void>("chantier_queues_save", { queues }),
  /** Tâches planifiées et exécutions (`scheduled-tasks.json`, voir src/modules/scheduledTasks/store.ts) ; null : aucune. */
  scheduledTasksLoad: () => invoke<unknown>("scheduled_tasks_load"),
  scheduledTasksSave: (data: unknown) => invoke<void>("scheduled_tasks_save", { data }),
  /** Dernier message de Claude dans la conversation d'une exécution ; null : pas (encore) de compte rendu. */
  scheduledReport: (sessionId: string, cwd: string) => invoke<string | null>("scheduled_report", { sessionId, cwd }),
  /** État git du projet ; null : pas en git. Erreur `pty.folderMissing` si le dossier n'existe pas. */
  scheduledGitState: (path: string) => invoke<GitState | null>("scheduled_git_state", { path }),
  /** Fichiers dont l'état git a changé depuis `before` ; `trackedOnly` : sans ceux que git ne suit pas. */
  scheduledGitChanges: (before: GitState, trackedOnly: boolean) => invoke<string[]>("scheduled_git_changes", { before, trackedOnly }),
  scheduledCleanSetup: (project: string) => invoke<CleanSetup>("scheduled_clean_setup", { project }),
  /** Nouveau worktree du projet, sur une nouvelle branche qui part de son `HEAD` local. */
  scheduledWorktreeCreate: (path: string, name: string) => invoke<TaskWorktree>("scheduled_worktree_create", { path, name }),
  /** Commite tout le worktree, sans pousser ; hash court du dernier commit de la branche, null : rien n'a changé. */
  scheduledWorktreeCommit: (worktree: TaskWorktree, message: string) => invoke<string | null>("scheduled_worktree_commit", { worktree, message }),
  /** Un commit depuis le départ, ou du travail non commité. */
  scheduledWorktreeHasWork: (worktree: TaskWorktree) => invoke<boolean>("scheduled_worktree_has_work", { worktree }),
  /** Retire le worktree, avec sa branche et son travail si `discard` ; sinon refusé s'il reste du travail non commité. */
  scheduledWorktreeRemove: (worktree: TaskWorktree, discard: boolean) => invoke<void>("scheduled_worktree_remove", { worktree, discard }),
  /** `owner` tient l'ordinateur éveillé, ou le relâche : il ne l'est vraiment que quand plus personne ne le tient. */
  keepAwake: (owner: "queue" | "scheduledTasks", on: boolean) => invoke<void>("keep_awake", { owner, on }),
  /** Notification système ; `true` : un clic dessus émettra `system-notification-clicked` (Windows). */
  notifySystem: (title: string, body: string, sessionId: string | null) => invoke<boolean>("notify_system", { title, body, sessionId }),
  // Hubs (voir src-tauri/src/hubs.rs) : gérés par le backend, `saveConfig` les ignore.
  /** Crée un hub vide, placé en dernier. */
  hubCreate: (name: string, color: string | null) => invoke<HubCreated>("hub_create", { name, color }),
  hubUpdate: (hubId: string, name: string, color: string | null) => invoke<Config>("hub_update", { hubId, name, color }),
  /** Supprime le regroupement seulement (les conversations ne sont pas touchées). */
  hubDelete: (hubId: string) => invoke<Config>("hub_delete", { hubId }),
  /**
   * Range une conversation dans un hub avec ce rôle (ou change son rôle). Elle quitte son
   * ancien hub ; un nouveau coordinateur rétrograde l'ancien en exécutant.
   */
  hubSetMember: (hubId: string, conversationId: string, role: HubRole) =>
    invoke<Config>("hub_set_member", { hubId, conversationId, role }),
  hubRemoveMember: (hubId: string, conversationId: string) => invoke<Config>("hub_remove_member", { hubId, conversationId }),
  /** Marque un hub comme archivé, une fois ses conversations archivées. */
  hubMarkArchived: (hubId: string, sessionIds: string[]) => invoke<Config>("hub_mark_archived", { hubId, sessionIds }),
  /** Restaure un hub archivé et les conversations archivées avec lui. */
  hubRestore: (hubId: string) => invoke<RestoreProjectResult>("hub_restore", { hubId }),
  // Langues de l'interface (voir src/i18n/translate.ts et languages.rs).
  languagesList: () => invoke<LanguageInfo[]>("languages_list"),
  languageRead: (code: string) => invoke<unknown>("language_read", { code }),
  languageWrite: (code: string, data: unknown) => invoke<void>("language_write", { code, data }),
  languageDelete: (code: string) => invoke<void>("language_delete", { code }),
  /** `claude -p` (abonnement de l'utilisateur) ; `job` permet de l'arrêter avec `claudeCancel`. */
  claudeAsk: (job: string, model: string, system: string, prompt: string) => invoke<string>("claude_ask", { job, model, system, prompt }),
  claudeCancel: (job: string) => invoke<void>("claude_cancel", { job }),
  /** Dernières limites d'utilisation connues (null : aucune encore). */
  usageLimits: () => invoke<UsageLimits | null>("usage_limits"),
  /** Jetons consommés sur `[dayStarts[0], to[` (ms), rangés par jour (`dayStarts` : début de chacun). */
  usageReport: (dayStarts: number[], to: number) => invoke<UsageReport>("usage_report", { dayStarts, to }),
};

/**
 * Texte d'une erreur, dans la langue de l'interface. Le backend renvoie les erreurs que
 * l'utilisateur doit comprendre sous forme codée (`{"uiError":"pty.notFound","params":{…}}`,
 * voir `ui_error.rs`) : le texte est celui de la clé `error.<code>` du catalogue. Les autres
 * (sortie de git, erreurs système brutes) sont affichées telles quelles.
 */
export function errorMessage(e: unknown): string {
  const coded = parseUiError(e);
  if (!coded) return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
  const { uiError, params } = coded;
  const key = "error." + uiError;
  if (hasKey(key)) return t(key, params ?? {});
  const detail = params ? Object.values(params).filter((v) => v !== null && v !== undefined).join(" · ") : "";
  return detail ? `${uiError} : ${detail}` : uiError;
}

/**
 * Titre de repli d'une conversation sans titre (« Session 1a2b3c4d », écrit par le backend) dans
 * la langue de l'interface. Ne modifie pas `r` : rappelé par `scanStore` au changement de langue.
 */
export function localizeScan(r: ScanResult): ScanResult {
  const localize = (s: SessionInfo): SessionInfo =>
    s.titleSource === "none" && !s.provisional ? { ...s, title: t("app.session.fallbackTitle", { id: s.id.slice(0, 8) }) } : s;
  return { ...r, projects: r.projects.map((p) => ({ ...p, sessions: p.sessions.map(localize) })) };
}

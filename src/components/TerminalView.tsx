// Terminal intégré d'une conversation : xterm.js relié au pseudo-terminal du backend.
// Le composant reste monté quand on change d'onglet (il est seulement masqué), pour
// que la conversation continue de tourner et que rien ne soit perdu.
//
// Par-dessus le terminal, l'interface de conversation (ticket 05) affiche le `.jsonl` et
// envoie les messages tapés dans sa zone de saisie. Le terminal reste vivant dessous
// (seulement caché) et remonte tout seul quand Claude Code attend une interaction :
// - permission ou question (état « action requise », ticket 04) ;
// - commande `/…` envoyée depuis la zone de saisie (elle peut ouvrir un menu) ;
// - question de confiance d'un dossier : `claude` lancé mais aucun hook `SessionStart`
//   reçu après un court délai et, pour une nouvelle conversation, tant que son fichier n'a
//   pas de première ligne.
// Il redescend dès que l'agent reprend son travail. L'app ne répond jamais elle-même à une
// demande de permission : c'est l'utilisateur qui valide.
//
// Carte de permission (ADR 0008, réglage « Demandes de permission dans la conversation ») :
// une permission s'affiche en carte à la place de la zone de saisie (PermissionCard), avec les
// options lues sur l'écran du terminal ; un clic envoie les mêmes touches qu'au clavier. Si la
// boîte n'est pas reconnue à l'écran (PERMISSION_APPEAR_MS), le terminal remonte comme avant.
// Tant qu'une boîte est à l'écran, rien n'est envoyé, quel que soit l'état connu (Entrée la
// validerait) : voir src/pendingBox.ts.
// Même voie pour les questions AskUserQuestion (ticket 13, QuestionCard) : formulaire à la
// place de la zone de saisie ; « Envoyer » saisit les réponses dans le terminal étape par étape
// en relisant l'écran (driveQuestionAnswers), repli sur le terminal au moindre écart.
//
// Repli des lectures de l'écran : quand l'app attend une réaction de Claude Code à l'écran
// (nouveau mode après Maj+Tab, réponse ou confirmation après `/model`, question de confiance
// ou démarrage) et ne la reconnaît pas à temps, un bandeau le dit avec « Ouvrir le terminal » ;
// l'écran lu est journalisé dans la console de développement (motifs à mettre à jour).
// Ces lectures de l'écran sont dans ./terminalWatches.ts ; les règles de remontée et de
// descente du terminal dans src/terminalUp.ts.
//
// La barre d'outils porte aussi le bouton Hand off (voir src/handoff.ts) et, après un hand
// off, les liens « ← Suite de … » (vers la parente) et « Suite : … → » (vers la suite).
//
// Commandes de Claude Manager tapées dans la zone de saisie, interceptées avant Claude Code :
// `/pair-review` (module Review) et `/kill-and-check-skill` (module Skills : ferme l'onglet et
// lance l'analyse de fin de conversation, voir src/modules/skills/analysis.ts).
//
// Mise en veille (src/sleep.ts) : un onglet en arrière-plan dont l'agent attend le prochain
// message depuis `sleepAfterMs` voit son `claude` arrêté pour libérer la mémoire ; il est
// relancé (`--resume`) dès que l'onglet est réaffiché. Jamais pendant un tour, une permission
// ou une question en attente, un hand off, une boucle de review (auteur ou reviewer), les
// vérifications de fin de tour ou une correction automatique. Un onglet rouvert au démarrage
// (`term.restored`, src/openTabs.ts) commence en veille ; son premier lancement passe par `mayWake`.

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { ArrowLeft, ArrowRight, ClipboardList, FolderOpen, Handshake, Loader2, MessagesSquare, RotateCcw, SquareTerminal, TriangleAlert, X } from "lucide-react";
import { api, errorMessage, type CheckDrift, type ProjectCheck } from "../api";
import { killTerminal, newSessionInTerminal, ptyApi, resumeInTerminal, subscribePty } from "../pty";
import { activityDisplay, awaitsBackground, getActivity, isAgentBusy, isAwaitingPermission, subscribeActivity, type Activity } from "../activity";
import { setAsleep } from "../sleep";
import { editableMessage, markInterrupted, messageKey, onInterrupt, sendInterrupt, sendMessage, useConversation, type EditableMessage } from "../conversation";
import { ConversationInput, ConversationView } from "./ConversationView";
import { parsePairReview } from "../modules/review/command";
import { ConversationFooter, currentModel } from "./ConversationFooter";
import { contextWindow } from "../models";
import { ActivityBanner } from "./ActivityBanner";
import { watchInterrupt } from "../interrupt";
import { ESC } from "../screen";
import { GrillBackBar, GrillForm, useGrillMode } from "./Grill";
import { pendingRound } from "../grill";
import type { SearchFocus } from "./GlobalSearch";
import { SuggestionBanners, type SuggestionActionHandler } from "./Suggestions";
import { ACTION_HAND_OFF, cacheBannerSeen, dismissLocal, forgetLocal, getSuggestions, noteReply, type ColdInfo, type Suggestion } from "../suggestions";
import { cacheAlertTokens, cacheWarningTokens } from "../cacheWarning";
import { cancelHandoff, useHandoffBlocker, useHandoffReview, useHandoffState, type HandoffLineage } from "../handoff";
import { ConfirmCard } from "./ConfirmCard";
import { HandoffReviewCard } from "./HandoffReviewCard";
import { PermissionCard } from "./PermissionCard";
import { QuestionCard } from "./QuestionCard";
import { askQuestions, parseQuestionScreen, questionCardVisible } from "../questionPrompt";
import { parsePermissionPrompt, permissionCardVisible } from "../permissionPrompt";
import { upReducer, type TerminalUp } from "../terminalUp";
import { useConfirmWatch, usePermissionCard, useQuestionCard, useReadMiss, useTrustWatch, type ReadMiss } from "./terminalWatches";
import { t } from "../i18n";
import type { SlashEntry } from "../slashCommands";
import type { OpenTerminal } from "./TerminalTabs";
import { tSplit } from "../i18n/rich";
import { haltAutoFix, noteTerminalInput, noteUserMessage, registerAutoFix, useAutoFix, type AutoFixPort } from "../autoFixLoop";
import type { AutoFixContext } from "../autoFix";
import { isChecking, useTurnChecks } from "../checks";
import { ChecksBanner } from "./ChecksBanner";
import { ChecksDrift } from "./ChecksDrift";
import { ChecksProposal } from "./ChecksProposal";
import { ReviewBanner } from "../modules/review/ReviewBanner";
import { reviewOfReviewer, useReviewRun, useReviews } from "../modules/review/loop";
import { CHECK_SKILL_COMMAND } from "../modules/skills/settings";
import { assertNoBox, registerScreen } from "../pendingBox";
import { parseConfirmPrompt } from "../terminalPrompt";
import { fittingFontSize } from "../terminalFont";


/**
 * Actions de la conversation, déjà liées à elle par TerminalSlot (TerminalTabs.tsx). Une action
 * absente est une fonction désactivée.
 */
export interface TerminalActions {
  close: () => void;
  /** Avant de lancer un onglet rouvert au démarrage : faux si l'utilisateur y renonce (conversation
   *  peut-être ouverte ailleurs), l'onglet n'est alors plus affiché. */
  mayWake: () => Promise<boolean>;
  /** Appelé après chaque lancement réussi de `claude`, y compris hors de l'onglet pendant sa veille. */
  started: () => void;
  /** « Ignorer » sur une suggestion de cette conversation. */
  dismissSuggestion: (s: Suggestion) => void;
  /** Gestionnaires des actions des suggestions (voir SuggestionBanners). */
  suggestionActions: Partial<Record<string, SuggestionActionHandler>>;
  /** Hand off de cette conversation (barre d'outils, bandeau « Contexte rempli »). */
  handoff: () => void;
  /** Module Skills activé : `/kill-and-check-skill` tapé dans la zone de saisie ferme l'onglet et
   *  lance l'analyse de fin de conversation (Terminer). */
  checkSkill?: () => void;
  /** Ouvre une conversation par son identifiant (onglet, ou archives). */
  openConversation: (sessionId: string) => void;
  /** L'utilisateur tape dans le terminal ou la zone de saisie ; `cold` : cache expiré sur un
   *  contexte au-dessus du seuil (bandeau « cache expiré », voir noteTyping). */
  typing: (cold: ColdInfo | null) => void;
  /** Module Review activé : `/pair-review [reviewer]` tapé dans la zone de saisie lance une
   *  review au lieu d'être envoyé à Claude Code. `agent` : reviewer spécialisé, null : pitch de
   *  base. Rejetée avec une `InputError` (reviewer inconnu) : le message s'affiche sous la zone
   *  de saisie et le texte y reste. */
  review?: (agent: string | null) => Promise<void>;
  /** « Gérer les reviewers… » du menu après `/pair-review ` (onglet Review des réglages) ;
   *  `create` : « Créer un reviewer… ». */
  manageReviewers: (create: boolean) => void;
  /** Réglage des vérifications de fin de tour du projet (commande « à corriger »). */
  openChecksSettings: () => void;
  /** Correction automatique : réglage du projet, et dossier où une autre conversation travaille.
   *  null : conversation d'une tâche planifiée, exclue. */
  autoFix: () => Pick<AutoFixContext, "settings" | "sharedFolder"> | null;
  /** Active les vérifications trouvées dans le projet (voir ChecksProposal). */
  activateChecks: (projectKey: string, items: ProjectCheck[]) => void;
  /** Répond aux écarts proposés (voir ChecksDrift). */
  answerDrifts: (projectKey: string, drifts: CheckDrift[], accepted: ReadonlySet<string>) => void;
  /** Fait chercher les vérifications du projet par Claude. */
  askChecks: (projectKey: string) => void;
  /** Ouvre les Changements de cette conversation sur un tour. */
  openTurn: (turn: number) => void;
  /** Ouvre la fenêtre de diff de la review de cette conversation. */
  openReview: (authorId: string) => void;
  /** Ouvre la conversation reviewer d'une review. */
  openReviewer: (reviewerId: string, cwd: string) => void;
  /** Pied de conversation : « Préparer un prompt » dans le projet de cette conversation. */
  addPrompt: () => void;
  /** Barre d'outils : « Chantier », ouvre la vue Chantier du projet (absent : module inactif ou pas de chantier). */
  board?: () => void;
  /** « Ne plus prévenir pour cette conversation » (alerte « cache expiré »). */
  muteCacheAlert: () => void;
}

/** Réglages qui s'appliquent à la conversation. */
interface TerminalOptions {
  /** Délai avant la mise en veille quand l'onglet est inactif (null : jamais), voir src/sleep.ts. */
  sleepAfterMs: number | null;
  /** Alerte « cache expiré » avant envoi : seuil en % du contexte (null : coupée), voir src/cacheWarning.ts. */
  cacheAlertPercent: number | null;
  /** Demandes de permission en carte dans la conversation (ADR 0008) ; sinon le terminal remonte. */
  permissionCards: boolean;
  /** Taille du texte du terminal intégré, déjà bornée (src/terminalFont.ts). */
  fontSize: number;
}

interface Props {
  /** `isNew` : nouvelle conversation, `claude --session-id` au lieu de `--resume`. */
  term: OpenTerminal;
  active: boolean;
  /** Résultat de la recherche globale à montrer dans la conversation. */
  focus: SearchFocus | null;
  /** Parente et suite de cette conversation : liens « ← Suite de … » et « Suite : … → ». */
  lineage: HandoffLineage;
  on: TerminalActions;
  options: TerminalOptions;
}

type RunState =
  | { kind: "starting" }
  | { kind: "running" }
  /** En veille : `claude` arrêté pour libérer la mémoire, relancé au retour sur l'onglet. */
  | { kind: "asleep" }
  | { kind: "exited"; code: number | null }
  | { kind: "error"; message: string };

/** Commandes de l'app dans le menu `/…`, selon les modules activés (interceptées par `send`). */
function appCommands(review: boolean, checkSkill: boolean): SlashEntry[] | undefined {
  const list: SlashEntry[] = [];
  if (review) list.push({ name: "pair-review", description: t("review.command.description"), source: "app", argumentHint: t("review.command.hint") });
  if (checkSkill) list.push({ name: CHECK_SKILL_COMMAND, description: t("skills.command.description"), source: "app", argumentHint: null });
  return list.length ? list : undefined;
}

/** Après l'envoi d'une commande `/…`, l'évènement « message envoyé » qui suit est le sien. */
const COMMAND_GRACE_MS = 2000;

/** Ce qui était attendu, en infobulle du bandeau de repli. */
function readMissDetail(kind: ReadMiss): string {
  switch (kind) {
    case "mode":
      return t("conversation.readMiss.mode");
    case "model":
      return t("conversation.readMiss.model");
    case "trust":
      return t("conversation.readMiss.trust");
  }
}

/** Explication affichée au-dessus du terminal remonté tout seul. */
function upReason(up: TerminalUp): string | null {
  switch (up) {
    case "permission":
      return t("conversation.terminal.upPermission");
    case "question":
      return t("conversation.terminal.upQuestion");
    case "command":
      return t("conversation.terminal.upCommand");
    case "launch":
      return t("conversation.terminal.upLaunch");
    default:
      return null;
  }
}

export function TerminalView({ term, active, focus, lineage, on, options }: Props) {
  const { sessionId, cwd, isNew, restored } = term;
  const {
    close: onClose,
    mayWake: onMayWake,
    started: onStarted,
    dismissSuggestion: onDismissSuggestion,
    suggestionActions,
    handoff: onHandoff,
    checkSkill: onCheckSkill,
    openConversation: onOpenConversation,
    typing: onTyping,
    review: onReview,
    manageReviewers: onManageReviewers,
    openChecksSettings: onChecksSettings,
    autoFix: onAutoFix,
    activateChecks: onActivateChecks,
    answerDrifts: onAnswerDrifts,
    askChecks: onAskChecks,
    openTurn: onOpenTurn,
    openReview: onOpenReview,
    openReviewer: onOpenReviewer,
    addPrompt: onAddPrompt,
    board: onBoard,
    muteCacheAlert: onMuteCacheAlert,
  } = on;
  const { sleepAfterMs, cacheAlertPercent, permissionCards, fontSize } = options;
  const hostRef = useRef<HTMLDivElement>(null);
  /** Boucle automatique de review en cours : la saisie est verrouillée (ADR 0004). */
  const reviewRun = useReviewRun(sessionId);
  /** Boucle de review dont cette conversation est le reviewer (la boucle lui écrit). */
  const reviewerOf = reviewOfReviewer(useReviews(), sessionId);
  const reviewerRun = useReviewRun(reviewerOf?.authorId ?? "");
  // Lu par le terminal (abonnement créé une fois) : toujours la version à jour.
  const onTypingRef = useRef<() => void>(() => {});
  // Conversation fermée : le bandeau ajouté à la frappe disparaît.
  useEffect(() => () => forgetLocal(sessionId), [sessionId]);

  /** Raison pour laquelle Hand off est grisé (null : disponible). */
  const handoffReason = useHandoffBlocker(sessionId);
  const handoffPhase = useHandoffState(sessionId);
  /** Résumé de passation à relire, à la place de la zone de saisie. */
  const handoffReview = useHandoffReview(sessionId);
  /** Actions des bandeaux de suggestion, avec Hand off pour cette conversation. */
  const bannerActions = useMemo(
    () => ({
      ...suggestionActions,
      [ACTION_HAND_OFF]: {
        run: () => {
          dismissLocal(sessionId);
          onHandoff();
        },
        disabledReason: handoffReason,
      },
    }),
    [suggestionActions, onHandoff, handoffReason, sessionId],
  );
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [state, setState] = useState<RunState>({ kind: restored ? "asleep" : "starting" });
  const stateRef = useRef(state);
  stateRef.current = state;
  /** `claude` est arrêté pour la mise en veille : sa fin n'est pas une sortie à signaler. */
  const sleepingRef = useRef(!!restored);

  const conversation = useConversation(sessionId, cwd);
  /** Cache expiré sur un contexte au-dessus du seuil : jetons à relire et dernière réponse ;
   *  null sinon, règle coupée ou muette, et jamais pendant un hand off ou une boucle de review. */
  const coldInfo = (): ColdInfo | null => {
    if (cacheAlertPercent == null || handoffPhase || reviewRun || reviewerRun) return null;
    const meta = conversation.meta;
    // Fenêtre relevée par la ligne d'état, sinon celle du modèle (comme le pied).
    const model = currentModel(meta);
    const window = getSuggestions().contexts.get(sessionId)?.contextWindowSize ?? (model ? contextWindow(model.id) : null);
    const tokens = cacheWarningTokens({ meta, now: Date.now(), threshold: cacheAlertTokens(cacheAlertPercent, window), busy: false });
    return tokens != null && meta.usageAt != null ? { tokens, replyAt: meta.usageAt } : null;
  };
  onTypingRef.current = () => onTyping(coldInfo());
  // Nouvelle réponse : le bandeau de frappe n'a plus lieu d'être.
  useEffect(() => noteReply(sessionId, conversation.meta.usageAt), [sessionId, conversation.meta.usageAt]);
  /** Série de questions de Claude encore sans réponse : formulaire à la place de la zone de saisie. */
  const grill = useMemo(() => pendingRound(conversation.entries), [conversation.entries]);
  const grillMode = useGrillMode(sessionId, grill);
  const [up, dispatchUp] = useReducer(upReducer, null as TerminalUp);
  /** Moment où une commande `/…` a été envoyée depuis la zone de saisie. */
  const commandSentAt = useRef(0);
  /** La commande `/…` envoyée a lancé un tour de l'agent (ce n'était pas un menu). */
  const commandTurn = useRef(false);

  /** L'agent travaille sur le dernier message (ou attend une permission pendant ce tour). */
  const [agentBusy, setAgentBusy] = useState(() => isAgentBusy(getActivity(sessionId)));
  /** État actuel de la conversation (mise en veille). */
  const [activity, setActivity] = useState<Activity | null>(() => getActivity(sessionId));
  /** Message en cours de modification : l'agent a été interrompu, la zone de saisie le contient. */
  const [editing, setEditing] = useState<EditableMessage | null>(null);
  /** Messages remplacés par leur version modifiée (pendant que l'app est ouverte). */
  const [replaced, setReplaced] = useState<ReadonlySet<string>>(() => new Set());
  const editable = useMemo(() => (agentBusy && !editing ? editableMessage(conversation.entries) : null), [agentBusy, editing, conversation.entries]);

  /** Lu par le suivi de l'état (abonnement créé une fois). */
  const permissionCardsRef = useRef(permissionCards);
  permissionCardsRef.current = permissionCards;

  /** Écran du terminal, même si l'utilisateur a remonté l'historique. */
  const screenLines = useCallback(() => {
    const term = termRef.current;
    if (!term) return [];
    const buf = term.buffer.active;
    const lines: string[] = [];
    for (let y = buf.baseY; y < buf.baseY + term.rows; y++) lines.push(buf.getLine(y)?.translateToString(true) ?? "");
    return lines;
  }, []);
  /** Réaction attendue non reconnue à l'écran : bandeau « Ouvrir le terminal » (voir en-tête). */
  const { readMiss, reportReadMiss, clearReadMiss } = useReadMiss(screenLines);
  /** Ouvre le terminal (bouton du bandeau) : le bandeau a fait son office. */
  const openTerminalFromMiss = () => {
    clearReadMiss();
    dispatchUp({ type: "set", up: "manual" });
  };
  useTrustWatch(sessionId, screenLines, dispatchUp, { reportReadMiss, clearReadMiss });

  // Écran relu avant chaque envoi, y compris ceux de l'app (hand off, review, file du Chantier…).
  const showBoxRef = useRef<() => void>(() => {});
  useEffect(() => registerScreen(sessionId, screenLines, () => showBoxRef.current()), [sessionId, screenLines]);

  // Échap envoyé par l'app ou tapé dans le terminal : Claude Code ne signale pas toujours
  // l'interruption, elle est alors lue à l'écran (voir src/interrupt.ts).
  const interruptedRef = useRef<() => void>(() => {});
  useEffect(() => {
    let stopWatch = () => {};
    const watch = () => {
      stopWatch();
      stopWatch = watchInterrupt(sessionId, screenLines);
    };
    interruptedRef.current = watch;
    const off = onInterrupt(sessionId, () => {
      haltAutoFix(sessionId);
      watch();
    });
    return () => {
      off();
      stopWatch();
    };
  }, [sessionId, screenLines]);
  const { confirm, watchConfirm, showConfirm } = useConfirmWatch(screenLines, conversation.meta.modelSwitch?.line ?? null, reportReadMiss);
  /** Réponse à la boîte depuis la carte : touches envoyées au terminal, comme au clavier. */
  const answerConfirm = (keys: string) => {
    ptyApi.write(sessionId, keys).catch(() => {});
  };

  const onStartedRef = useRef(onStarted);
  onStartedRef.current = onStarted;

  // Suit l'état de la conversation (hooks de Claude Code, ticket 04).
  useEffect(() => {
    const onActivity = (a: Activity | null) => {
      setAgentBusy(isAgentBusy(a));
      setActivity(a);
      // Relancé ailleurs pendant la veille (boucle de review, commentaire des Changements) : la
      // conversation se réveille, et un onglet rouvert au démarrage compte comme lancé.
      if (a && stateRef.current.kind === "asleep") {
        sleepingRef.current = false;
        setAsleep(sessionId, false);
        setState({ kind: "running" });
        onStartedRef.current();
      }
      if (a && isAwaitingPermission(a)) {
        // Permission ou question AskUserQuestion en carte : le terminal ne remonte qu'en repli
        // (boîte non reconnue).
        const asCard = permissionCardsRef.current && (a.kind === "permission" || askQuestions(a.request) !== null);
        if (!asCard) dispatchUp({ type: "raise", reason: a.kind === "question" ? "question" : "permission" });
      } else if (a?.state === "running") {
        // Le message de la commande `/…` elle-même ne compte pas (son menu est peut-être ouvert).
        const ownCommand = a.kind === "prompt" && Date.now() - commandSentAt.current < COMMAND_GRACE_MS;
        if (ownCommand) commandTurn.current = true;
        else dispatchUp({ type: "lower" });
      } else if (a?.state === "waiting" && a.kind === "turn" && commandTurn.current) {
        // Fin du tour lancé par une commande `/…` : sa réponse s'affiche dans la conversation.
        commandTurn.current = false;
        dispatchUp({ type: "lower", reason: "command" });
      } else if (a?.state === "waiting" && a.kind === "error") {
        // Limite d'utilisation atteinte : Claude Code ouvre un menu. Caché sous la conversation,
        // il avalerait le premier message envoyé après la remise à zéro : il passe en carte.
        watchConfirm(false, a.detail === "rate_limit");
      }
    };
    onActivity(getActivity(sessionId));
    return subscribeActivity(sessionId, onActivity);
  }, [sessionId, watchConfirm]);

  /**
   * « Arrêter » : interrompt l'agent. Pendant la rédaction d'un résumé de hand off, c'est aussi
   * l'annulation du hand off, sans attendre que l'interruption soit constatée (aucun hook ne la
   * signale). `cancelHandoff` interrompt lui-même l'agent.
   */
  const stop = () => {
    if (handoffPhase === "summary") cancelHandoff(sessionId);
    else sendInterrupt(sessionId).catch(() => {});
  };

  /** ✏️ sur le dernier message : interrompt l'agent et met le message dans la zone de saisie. */
  const startEdit = (m: EditableMessage) => {
    sendInterrupt(sessionId).catch(() => {});
    dispatchUp({ type: "lower" }); // une permission en attente est annulée par l'interruption
    setEditing(m);
  };

  /** Change à chaque refus : la zone de saisie reprend le focus pour la consigne. */
  const [inputFocus, setInputFocus] = useState(0);
  const focusInput = useCallback(() => setInputFocus((n) => n + 1), []);
  /** Boîte de permission trouvée à l'écran avant un envoi, alors que l'état ne la disait pas. */
  const [boxFound, setBoxFound] = useState(false);
  /** Une permission attend et doit s'afficher en carte. */
  const awaitingPermission = permissionCards && state.kind === "running" && (boxFound || (activity?.state === "waiting" && activity.kind === "permission"));
  const { perm, answerPermission, showPermission } = usePermissionCard(sessionId, awaitingPermission, screenLines, dispatchUp, focusInput);
  const boxGone = state.kind !== "running" || perm?.phase === "closed" || perm?.phase === "fallback";
  useEffect(() => {
    if (boxGone) setBoxFound(false);
  }, [boxGone]);
  const { askList, questionKey, ask, sendQuestionAnswers, declineQuestions, showQuestions } = useQuestionCard(
    sessionId,
    activity,
    permissionCards && state.kind === "running",
    screenLines,
    dispatchUp,
    focusInput,
  );
  /** Le terminal garde sa taille (voir l'ajustement au conteneur). */
  const freezeFitRef = useRef(false);

  /** Envoi refusé, une boîte est à l'écran : sa carte revient, ou le terminal si elle n'en a pas. */
  showBoxRef.current = () => {
    const lines = screenLines();
    const a = getActivity(sessionId);
    const qs = a?.state === "waiting" && a.kind === "question" ? askQuestions(a.request) : null;
    const questions = qs && parseQuestionScreen(lines, qs);
    if (questions && permissionCards) return showQuestions(questions.kind === "question" && questions.otherRow !== null);
    const box = parseConfirmPrompt(lines);
    if (box) return showConfirm(box);
    const prompt = parsePermissionPrompt(lines);
    if (prompt && permissionCards) {
      setBoxFound(true);
      return showPermission(prompt);
    }
    dispatchUp({ type: "fallback", reason: prompt ? "permission" : "question" });
  };
  /** `quiet` : commande dont on connaît l'effet (ex. `/model opus`), qui n'ouvre aucun menu.
   *  `auto` : message de la correction automatique, pas de l'utilisateur. */
  const send = async (text: string, opts?: { quiet?: boolean; auto?: boolean }) => {
    assertNoBox(sessionId); // le texte reste dans la zone de saisie
    if (!opts?.quiet && !opts?.auto) noteUserMessage(sessionId);
    const review = onReview && parsePairReview(text);
    if (onReview && review) {
      await onReview(review.agent);
      setEditing(null); // la zone de saisie se vide, le brouillon mis de côté revient
      return;
    }
    if (onCheckSkill && text.trim() === `/${CHECK_SKILL_COMMAND}`) {
      onCheckSkill();
      setEditing(null);
      return;
    }
    if (editing) {
      await sendMessage(sessionId, text);
      setReplaced((r) => new Set(r).add(messageKey(editing)));
      setEditing(null);
      return;
    }
    const isCommand = text.startsWith("/");
    if (isCommand) {
      commandSentAt.current = Date.now();
      commandTurn.current = false;
    }
    await sendMessage(sessionId, text);
    // Une commande `/…` peut ouvrir un menu interactif : le terminal remonte.
    if (isCommand && !opts?.quiet) dispatchUp({ type: "raise", reason: "command" });
    else if (isCommand) watchConfirm(/^\/model\b/.test(text));
  };
  // Correction automatique : lue à la fin des vérifications, onglet affiché ou non.
  const draftRef = useRef(false);
  const onDraft = useCallback((draft: boolean) => void (draftRef.current = draft), []);
  const autoFixPort = useRef<AutoFixPort>(null!);
  autoFixPort.current = {
    context: () => {
      const project = onAutoFix();
      return project && { ...project, editing: !!editing || !!grill || !!handoffPhase || !!reviewRun, draft: draftRef.current };
    },
    send: (text) => send(text, { auto: true }),
  };
  useEffect(
    () => registerAutoFix(sessionId, { context: () => autoFixPort.current.context(), send: (text) => autoFixPort.current.send(text) }),
    [sessionId],
  );
  const terminalShown = up !== null;
  /** Carte de permission à la place de la zone de saisie (le terminal remonté montre déjà la boîte). */
  const permissionVisible = permissionCardVisible(perm) && !terminalShown;
  /** Carte de questions AskUserQuestion à la place de la zone de saisie. */
  const questionVisible = !!askList && questionCardVisible(ask) && !terminalShown;
  // Carte de permission ou de questions affichée : le terminal caché garde sa taille.
  const fitFrozen = permissionVisible || questionVisible;
  freezeFitRef.current = fitFrozen;
  /** Série de questions affichée en formulaire plein espace (la conversation et le terminal sont repliés). */
  const formVisible = grillMode.showForm && !handoffReview && !terminalShown && !confirm && !permissionVisible && !questionVisible;
  /** Confirmation de Claude Code affichée en carte (le terminal remonté la montre déjà). */
  const confirmVisible = !!confirm && !terminalShown && !permissionVisible && !questionVisible;
  /** Lance `claude --resume` ou `--session-id` (au montage, et via « Relancer »). */
  const start = useCallback(async () => {
    const term = termRef.current;
    if (!term) return;
    sleepingRef.current = false;
    setAsleep(sessionId, false);
    setState({ kind: "starting" });
    try {
      await (isNew ? newSessionInTerminal : resumeInTerminal)(sessionId, cwd, term.cols, term.rows);
      setState({ kind: "running" });
      onStartedRef.current();
    } catch (e) {
      setState({ kind: "error", message: errorMessage(e) });
    }
  }, [sessionId, cwd, isNew]);

  // Création du terminal xterm, une seule fois par conversation ouverte.
  useEffect(() => {
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
      fontSize,
      // La conversation complète est relue dans le `.jsonl` : inutile de tout garder ici
      // (chaque ligne de défilement coûte de la mémoire, onglet par onglet).
      scrollback: 1000,
      allowProposedApi: false,
      theme: { background: "#0f1115", foreground: "#e6e8ee", cursor: "#d97757", selectionBackground: "#3a4256" },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(hostRef.current!);
    termRef.current = term;
    fitRef.current = fit;
    try {
      fit.fit();
    } catch {
      /* conteneur encore masqué */
    }

    // Copier-coller : Ctrl+C copie s'il y a une sélection (sinon interrompt, comme d'habitude),
    // Ctrl+V et Ctrl+Maj+V collent (le navigateur déclenche le collage, xterm l'envoie).
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== "keydown" || !ev.ctrlKey) return true;
      const k = ev.key.toLowerCase();
      if (k === "c" && (ev.shiftKey || term.hasSelection())) {
        if (term.hasSelection()) navigator.clipboard?.writeText(term.getSelection()).catch(() => {});
        term.clearSelection();
        ev.preventDefault();
        return false;
      }
      if (k === "v") return false;
      return true;
    });

    const dataSub = term.onData((d) => {
      // Les séquences d'échappement (flèches, réponses du terminal, focus) ne sont pas une frappe de message.
      if (!d.startsWith("\x1b")) onTypingRef.current?.();
      if (d === ESC && getActivity(sessionId)?.state === "running") {
        markInterrupted(sessionId);
        haltAutoFix(sessionId);
        interruptedRef.current();
      }
      noteTerminalInput(sessionId, d);
      ptyApi.write(sessionId, d).catch(() => {});
    });
    const resizeSub = term.onResize(({ cols, rows }) => ptyApi.resize(sessionId, cols, rows).catch(() => {}));

    let unsubscribe: (() => void) | null = null;
    let disposed = false;
    // Rouvert au démarrage : lancé seulement à l'affichage.
    const asleep = stateRef.current.kind === "asleep";
    if (asleep) setAsleep(sessionId, true);
    subscribePty(sessionId, {
      onData: (d) => term.write(d),
      onExit: (code) => {
        if (sleepingRef.current) return;
        setState({ kind: "exited", code });
      },
    }).then((u) => {
      if (disposed) u();
      else {
        unsubscribe = u;
        if (!asleep) start();
      }
    });

    return () => {
      disposed = true;
      setAsleep(sessionId, false);
      unsubscribe?.();
      dataSub.dispose();
      resizeSub.dispose();
      term.dispose();
      termRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Ajuste la taille au conteneur (fenêtre redimensionnée, onglet réaffiché, taille du texte
  // changée, carte fermée).
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const refit = () => {
      if (!host.offsetParent) return; // masqué
      // Carte de permission ou de questions affichée : elle réduit la place sous la conversation ;
      // le terminal garde sa taille, sinon Claude Code redessinerait sa boîte sur quelques lignes
      // et l'écran ne serait plus lisible.
      if (freezeFitRef.current) return;
      // La taille du texte suit les mêmes règles : elle change les lignes et les colonnes.
      const term = termRef.current;
      const fit = fitRef.current;
      if (!term || !fit) return;
      const setSize = (size: number) => {
        if (term.options.fontSize !== size) term.options.fontSize = size;
      };
      try {
        setSize(
          fittingFontSize(fontSize, (size) => {
            setSize(size);
            return fit.proposeDimensions();
          }),
        );
        fit.fit();
      } catch {
        /* ignoré */
      }
    };
    const ro = new ResizeObserver(refit);
    ro.observe(host);
    if (active) refit();
    return () => ro.disconnect();
  }, [active, fontSize, fitFrozen]);

  // Le terminal affiché reçoit le clavier (sinon c'est la zone de saisie).
  useEffect(() => {
    if (active && terminalShown) termRef.current?.focus();
  }, [active, terminalShown]);

  const relaunch = () => {
    termRef.current?.reset();
    start();
  };

  // Vérifications de fin de tour ou correction automatique en cours : la main n'est pas encore rendue.
  const turnChecks = useTurnChecks(sessionId);
  const fixing = useAutoFix(sessionId)?.phase === "fixing";
  const checking = isChecking(turnChecks) || fixing;
  /** Dernier moment où l'onglet était affiché, ou ses vérifications en cours. */
  const idleFrom = useRef(Date.now());
  useEffect(() => {
    idleFrom.current = Date.now();
  }, [active, checking]);

  // Onglet inactif dont l'agent attend le prochain message : `claude` est arrêté après le délai.
  const canSleep =
    sleepAfterMs !== null &&
    !active &&
    state.kind === "running" &&
    activityDisplay(activity) === "yours" &&
    // L'agent attend un travail lancé en arrière-plan : l'arrêter le perdrait.
    !awaitsBackground(activity) &&
    !checking &&
    !handoffPhase &&
    !reviewRun &&
    !reviewerRun;
  useEffect(() => {
    if (!canSleep || sleepAfterMs === null) return;
    const idleSince = Math.max(idleFrom.current, activity?.at ?? 0);
    const timer = setTimeout(() => {
      sleepingRef.current = true;
      setAsleep(sessionId, true);
      setState({ kind: "asleep" });
      dispatchUp({ type: "set", up: null });
      killTerminal(sessionId).catch(() => {});
      // Libère aussi l'historique du terminal ; la conversation reste lisible (`.jsonl`).
      termRef.current?.reset();
    }, Math.max(0, idleSince + sleepAfterMs - Date.now()));
    return () => clearTimeout(timer);
  }, [canSleep, sleepAfterMs, activity, sessionId]);

  // Retour sur un onglet en veille : `claude --resume`.
  const waking = useRef(false);
  useEffect(() => {
    if (!active || state.kind !== "asleep" || waking.current) return;
    if (!restored) {
      start();
      return;
    }
    waking.current = true;
    void onMayWake().then((ok) => {
      waking.current = false;
      if (ok && stateRef.current.kind === "asleep") start();
    });
  }, [active, state.kind, start, restored, onMayWake]);

  const parentText = tSplit("conversation.toolbar.parent", "title");
  const successorText = tSplit("conversation.toolbar.successor", "title");

  return (
    <div className="terminal-view" style={{ display: active ? undefined : "none" }}>
      {state.kind === "exited" && (
        <div className="banner terminal-banner">
          <TriangleAlert size={15} />
          <span>{state.code != null ? t("conversation.terminal.exitedWithCode", { code: String(state.code) }) : t("conversation.terminal.exited")}</span>
          <button className="btn small primary" onClick={relaunch}>
            <RotateCcw size={13} /> {t("conversation.terminal.relaunch")}
          </button>
          <button className="btn small ghost" onClick={onClose}>
            <X size={13} /> {t("conversation.terminal.closeTab")}
          </button>
        </div>
      )}
      {state.kind === "error" && (
        <div className="banner warn terminal-banner">
          <TriangleAlert size={15} />
          <span className="terminal-error">{state.message}</span>
          <button className="btn small" onClick={relaunch}>
            <RotateCcw size={13} /> {t("conversation.terminal.retry")}
          </button>
        </div>
      )}
      <div className="conv-toolbar">
        {terminalShown ? (
          <button className="btn small" onClick={() => dispatchUp({ type: "set", up: null })} title={t("conversation.toolbar.backToConversationTitle")}>
            <MessagesSquare size={13} /> {t("conversation.toolbar.backToConversation")}
          </button>
        ) : (
          <button className="btn small" onClick={() => dispatchUp({ type: "set", up: "manual" })} title={t("conversation.toolbar.showTerminalTitle")}>
            <SquareTerminal size={13} /> {t("conversation.toolbar.showTerminal")}
          </button>
        )}
        <button
          className="btn small"
          onClick={() => api.openFolder(cwd).catch(() => {})}
          title={t("conversation.toolbar.openFolderTitle", { path: cwd })}
        >
          <FolderOpen size={13} /> {t("conversation.toolbar.openFolder")}
        </button>
        <button
          className="btn small"
          disabled={!!handoffReason}
          onClick={onHandoff}
          title={handoffReason ?? t("conversation.toolbar.handoffTitle")}
        >
          <Handshake size={13} /> {t("conversation.toolbar.handoff")}
        </button>
        {onBoard && (
          <button className="btn small" onClick={onBoard} title={t("chantier.entry.openHint")}>
            <ClipboardList size={13} /> {t("chantier.entry.open")}
          </button>
        )}
        {upReason(up) && <span className="conv-toolbar-reason">{upReason(up)}</span>}
        {(lineage.parent || lineage.successor) && (
          <span className="conv-lineage">
            {lineage.parent && (
              <button className="link-btn" onClick={() => onOpenConversation(lineage.parent!.id)} title={t("conversation.toolbar.parentTitle")}>
                <ArrowLeft size={12} /> {parentText[0]}<em>{lineage.parent.title}</em>{parentText[1]}
              </button>
            )}
            {lineage.successor && (
              <button className="link-btn" onClick={() => onOpenConversation(lineage.successor!.id)} title={t("conversation.toolbar.successorTitle")}>
                {successorText[0]}<em>{lineage.successor.title}</em>{successorText[1]} <ArrowRight size={12} />
              </button>
            )}
          </span>
        )}
      </div>
      {handoffPhase && handoffPhase !== "review" && (
        <div className="banner handoff-banner" role="status">
          <Loader2 size={14} className="spin" />
          <span className="handoff-banner-text">
            {handoffPhase === "summary"
              ? t("conversation.handoff.summary")
              : t("conversation.handoff.creating")}
          </span>
          {handoffPhase === "summary" && (
            <button className="btn small ghost" onClick={() => cancelHandoff(sessionId)} title={t("conversation.handoff.cancelTitle")}>
              <X size={12} /> {t("common.cancel")}
            </button>
          )}
        </div>
      )}
      {readMiss && !terminalShown && (
        <div className="banner warn read-miss-banner" role="status">
          <TriangleAlert size={14} />
          <span className="read-miss-text">
            <strong>{t("conversation.readMiss.label")}</strong> {readMissDetail(readMiss)}
          </span>
          <button className="btn small" onClick={openTerminalFromMiss} title={t("conversation.readMiss.openTerminalTitle")}>
            <SquareTerminal size={13} /> {t("conversation.permission.openTerminal")}
          </button>
          <button className="btn small ghost" onClick={() => clearReadMiss()} title={t("conversation.readMiss.dismiss")}>
            <X size={12} />
          </button>
        </div>
      )}
      <ReviewBanner sessionId={sessionId} onOpenConversation={onOpenConversation} onOpenReview={onOpenReview} onOpenReviewer={onOpenReviewer} />
      <SuggestionBanners sessionId={sessionId} onDismiss={onDismissSuggestion} actions={bannerActions} />
      <ChecksProposal sessionId={sessionId} onActivate={onActivateChecks} onDismiss={onDismissSuggestion} onAsk={onAskChecks} />
      <ChecksDrift sessionId={sessionId} onAnswer={onAnswerDrifts} />
      {/* Envoi impossible pendant un tour, une boucle de review, ou la modification d'un message
          (il remplacerait ce message). */}
      <ChecksBanner sessionId={sessionId} canSend={state.kind === "running" && !editing && !agentBusy && !reviewRun} onSend={send} onSettings={onChecksSettings} />
      <div className={"conv-stage" + (formVisible ? " collapsed" : "")}>
        <div className="terminal-host" ref={hostRef} />
        <ConversationView
          data={conversation}
          focus={focus}
          hidden={terminalShown}
          active={active}
          cwd={cwd}
          sessionId={sessionId}
          editable={state.kind === "running" ? editable : null}
          onEdit={startEdit}
          replaced={replaced}
          onOpenTurn={onOpenTurn}
        />
      </div>
      {grill && formVisible && (
        <GrillForm
          sessionId={sessionId}
          pending={grill}
          enabled={state.kind === "running"}
          onSend={send}
          onStop={stop}
          onFreeText={() => grillMode.setFreeText(true)}
          autoFocus={active && !terminalShown}
        />
      )}
      {grill && grillMode.freeTextOnRound && <GrillBackBar count={grill.round.questions.length} onBack={() => grillMode.setFreeText(false)} />}
      {confirm && confirmVisible && (
        <ConfirmCard prompt={confirm} onAnswer={answerConfirm} autoFocus={active} />
      )}
      {perm && permissionVisible && (
        <PermissionCard
          prompt={perm.phase === "shown" || perm.phase === "answered" ? perm.prompt : null}
          request={activity?.request ?? null}
          answered={perm.phase === "answered"}
          locked={perm.phase === "shown" && perm.lockedUntil !== undefined}
          onAnswer={answerPermission}
          onCancel={() => answerPermission(null)}
          onOpenTerminal={() => dispatchUp({ type: "set", up: "permission" })}
        />
      )}
      {ask && askList && questionVisible && ask.phase !== "fallback" && (
        <QuestionCard
          key={questionKey ?? ""}
          questions={askList}
          other={ask.phase !== "reading" && ask.other}
          phase={ask.phase}
          onSend={sendQuestionAnswers}
          onCancel={declineQuestions}
          onOpenTerminal={() => dispatchUp({ type: "set", up: "question" })}
        />
      )}
      {/* Reste monté sous une carte ou le terminal : le texte modifié est gardé. */}
      {handoffReview && (
        <HandoffReviewCard
          sessionId={sessionId}
          review={handoffReview}
          hidden={terminalShown || confirmVisible || permissionVisible || questionVisible}
          autoFocus={active}
        />
      )}
      {/* Bandeau d'activité : seulement pendant l'état « en cours » (voir ActivityBanner). */}
      {state.kind === "running" && activityDisplay(activity) === "running" && <ActivityBanner key={sessionId} sessionId={sessionId} />}
      {/* Gardée montée sous le formulaire : son brouillon reste. */}
      <div className="conv-input-slot" hidden={!!handoffReview || formVisible || confirmVisible || permissionVisible || questionVisible}>
      <ConversationInput
        enabled={state.kind === "running" && !reviewRun}
        onSend={send}
        onStop={stop}
        autoFocus={active && !terminalShown && !formVisible && !handoffReview}
        cwd={cwd}
        sessionId={sessionId}
        editing={editing}
        onCancelEdit={() => setEditing(null)}
        onTyping={() => onTypingRef.current()}
        onDraft={onDraft}
        focusSignal={inputFocus}
        appCommands={appCommands(!!onReview, !!onCheckSkill)}
        onManageReviewers={onReview ? onManageReviewers : undefined}
        cacheGuard={
          // Jamais pendant un hand off ou une boucle de review (auteur ou reviewer).
          cacheAlertPercent != null && !handoffPhase && !reviewRun && !reviewerRun
            ? {
                // Dernier garde-fou : seulement si le bandeau n'a pas été vu pour cette pause.
                tokens: () => {
                  const cold = coldInfo();
                  return cold && !cacheBannerSeen(sessionId, cold.replyAt) ? cold.tokens : null;
                },
                onHandoff,
                handoffDisabled: handoffReason,
                onMute: onMuteCacheAlert,
              }
            : undefined
        }
      />
      </div>
      <ConversationFooter
        sessionId={sessionId}
        meta={conversation.meta}
        headSkipped={conversation.headSkipped}
        enabled={state.kind === "running"}
        onCommand={send}
        onAddPrompt={onAddPrompt}
        onReadMiss={() => reportReadMiss("mode")}
      />
    </div>
  );
}

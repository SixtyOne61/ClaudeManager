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
// Tant qu'une boîte de permission est à l'écran, la zone de saisie n'envoie rien (Entrée la
// validerait).
// Même voie pour les questions AskUserQuestion (ticket 13, QuestionCard) : formulaire à la
// place de la zone de saisie ; « Envoyer » saisit les réponses dans le terminal étape par étape
// en relisant l'écran (driveQuestionAnswers), repli sur le terminal au moindre écart.
//
// Repli des lectures de l'écran : quand l'app attend une réaction de Claude Code à l'écran
// (nouveau mode après Maj+Tab, réponse ou confirmation après `/model`, question de confiance
// ou démarrage) et ne la reconnaît pas à temps, un bandeau le dit avec « Ouvrir le terminal » ;
// l'écran lu est journalisé dans la console de développement (motifs à mettre à jour).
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
// ou une question en attente, un hand off ou une boucle de review (auteur ou reviewer).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { ArrowLeft, ArrowRight, ClipboardList, FolderOpen, Handshake, Loader2, MessagesSquare, RotateCcw, SquareTerminal, TriangleAlert, X } from "lucide-react";
import { api, errorMessage } from "../api";
import { killTerminal, newSessionInTerminal, ptyApi, resumeInTerminal, subscribePty } from "../pty";
import { activityDisplay, awaitsBackground, getActivity, isAwaitingPermission, subscribeActivity, type Activity } from "../activity";
import { setAsleep } from "../sleep";
import { editableMessage, messageKey, sendEditedMessage, sendInterrupt, sendMessage, useConversation, type EditableMessage } from "../conversation";
import { ConversationInput, ConversationView } from "./ConversationView";
import { parsePairReview } from "../modules/review/command";
import { ConversationFooter, currentModel } from "./ConversationFooter";
import { contextWindow } from "../models";
import { ActivityBanner } from "./ActivityBanner";
import { GrillBackBar, GrillForm, useGrillMode } from "./Grill";
import { pendingRound } from "../grill";
import type { SearchFocus } from "./GlobalSearch";
import { SuggestionBanners, type SuggestionActionHandler } from "./Suggestions";
import { ACTION_HAND_OFF, cacheBannerSeen, dismissLocal, forgetLocal, getSuggestions, noteReply, type ColdInfo, type Suggestion } from "../suggestions";
import { cacheAlertTokens, cacheWarningTokens } from "../cacheWarning";
import { cancelHandoff, useHandoffBlocker, useHandoffState, type HandoffLineage } from "../handoff";
import { answerKeys, CANCEL_KEYS, modelReplyShown, parseConfirmPrompt, samePrompt, type ConfirmPrompt } from "../terminalPrompt";
import { ConfirmCard } from "./ConfirmCard";
import { PermissionCard } from "./PermissionCard";
import { QuestionCard } from "./QuestionCard";
import {
  askQuestions,
  driveQuestionAnswers,
  parseQuestionScreen,
  questionCardVisible,
  stepQuestionWatch,
  type QuestionAnswer,
  type QuestionWatch,
} from "../questionPrompt";
import {
  asConfirm,
  isNegativeOption,
  parsePermissionPrompt,
  permissionCardVisible,
  stepPermissionWatch,
  type PermissionWatch,
} from "../permissionPrompt";
import { t } from "../i18n";
import type { SlashEntry } from "../slashCommands";
import { tSplit } from "../i18n/rich";
import { ReviewBanner } from "../modules/review/ReviewBanner";
import { reviewOfReviewer, useReviewRun, useReviews } from "../modules/review/loop";
import { CHECK_SKILL_COMMAND } from "../modules/skills/settings";
import { registerScreen } from "../modules/chantier/queueRunner";


interface Props {
  sessionId: string;
  cwd: string;
  /** Nouvelle conversation : `claude --session-id` au lieu de `--resume`. */
  isNew?: boolean;
  active: boolean;
  onClose: () => void;
  /** Appelé après chaque lancement réussi de `claude`. */
  onStarted?: () => void;
  /** Résultat de la recherche globale à montrer dans la conversation. */
  focus?: SearchFocus | null;
  /** « Ignorer » sur une suggestion de cette conversation. */
  onDismissSuggestion?: (s: Suggestion) => void;
  /** Gestionnaires des actions des suggestions (voir SuggestionBanners). */
  suggestionActions?: Partial<Record<string, SuggestionActionHandler>>;
  /** Hand off de cette conversation (barre d'outils, bandeau « Contexte rempli »). */
  onHandoff?: () => void;
  /** Module Skills activé : `/kill-and-check-skill` tapé dans la zone de saisie ferme l'onglet et
   *  lance l'analyse de fin de conversation (Terminer). */
  onCheckSkill?: () => void;
  /** Parente et suite de cette conversation : liens « ← Suite de … » et « Suite : … → ». */
  lineage?: HandoffLineage;
  /** Ouvre une conversation par son identifiant (onglet, ou archives). */
  onOpenConversation?: (sessionId: string) => void;
  /** L'utilisateur tape dans le terminal ou la zone de saisie ; `cold` : cache expiré sur un
   *  contexte au-dessus du seuil (bandeau « cache expiré », voir noteTyping). */
  onTyping?: (cold: ColdInfo | null) => void;
  /** Module Review activé : `/pair-review [reviewer]` tapé dans la zone de saisie lance une
   *  review au lieu d'être envoyé à Claude Code. `agent` : reviewer spécialisé, null : pitch de
   *  base. Rejetée avec une `InputError` (reviewer inconnu) : le message s'affiche sous la zone
   *  de saisie et le texte y reste. */
  onReview?: (agent: string | null) => Promise<void>;
  /** Module Review activé : « Gérer les reviewers… » du menu après `/pair-review ` (onglet
   *  Review des réglages) ; `create` : « Créer un reviewer… ». */
  onManageReviewers?: (create: boolean) => void;
  /** Ouvre la fenêtre de diff de la review de cette conversation. */
  onOpenReview?: (authorId: string) => void;
  /** Ouvre la conversation reviewer d'une review. */
  onOpenReviewer?: (reviewerId: string, cwd: string) => void;
  /** Pied de conversation : « Mettre un prompt en attente » dans le projet de cette conversation. */
  onAddPrompt?: () => void;
  /** Barre d'outils : « Chantier », ouvre la vue Chantier du projet (absent : module inactif ou pas de chantier). */
  onBoard?: () => void;
  /** Délai avant la mise en veille quand l'onglet est inactif (null : jamais), voir src/sleep.ts. */
  sleepAfterMs?: number | null;
  /** Alerte « cache expiré » avant envoi : seuil en % du contexte (null : coupée), voir src/cacheWarning.ts. */
  cacheAlertPercent?: number | null;
  /** « Ne plus prévenir pour cette conversation » (alerte « cache expiré »). */
  onMuteCacheAlert?: () => void;
  /** Demandes de permission en carte dans la conversation (ADR 0008) ; sinon le terminal remonte. */
  permissionCards?: boolean;
}

type RunState =
  | { kind: "starting" }
  | { kind: "running" }
  /** En veille : `claude` arrêté pour libérer la mémoire, relancé au retour sur l'onglet. */
  | { kind: "asleep" }
  | { kind: "exited"; code: number | null }
  | { kind: "error"; message: string };

/**
 * Pourquoi le terminal est affiché par-dessus la conversation (null : conversation affichée).
 * `manual` : « Voir le terminal », il ne redescend que sur demande.
 */
type TerminalUp = null | "manual" | "permission" | "question" | "command" | "launch";

/** Question de confiance du dossier posée par Claude Code au démarrage (selon les versions :
 *  « Do you trust the files in this folder? », « …one you trust? », « Yes, I trust this folder »). */
/** Commandes de l'app dans le menu `/…`, selon les modules activés (interceptées par `send`). */
function appCommands(review: boolean, checkSkill: boolean): SlashEntry[] | undefined {
  const list: SlashEntry[] = [];
  if (review) list.push({ name: "pair-review", description: t("review.command.description"), source: "app", argumentHint: t("review.command.hint") });
  if (checkSkill) list.push({ name: CHECK_SKILL_COMMAND, description: t("skills.command.description"), source: "app", argumentHint: null });
  return list.length ? list : undefined;
}

// Lectures de l'écran du terminal (xterm) : aucune ne tourne en continu.
// - Confiance dans le dossier : seulement après le lancement de `claude` (évènement `Launch`),
//   arrêtée dès que la question s'affiche, au premier hook reçu (`SessionStart`…) ou après
//   TRUST_WATCH_MS.
// - Boîte de confirmation (« Switch model? ») : seulement après l'envoi d'une commande
//   « silencieuse » ou un tour arrêté par une erreur (menu de la limite d'utilisation)
//   (`watchConfirm`), arrêtée quand la boîte disparaît ou si elle n'est pas apparue après
//   CONFIRM_APPEAR_MS. Relue aussi une fois avant chaque envoi (`guardConfirm`).
// - Carte de permission : seulement pendant qu'une permission attend (hook `PermissionRequest`).
const TRUST_PROMPT = /trust (the files in )?this folder|one you trust/i;
/** Entre le lancement et le hook `SessionStart`, l'écran du terminal est relu à cet intervalle… */
const TRUST_POLL_MS = 400;
/** …pendant au plus ce délai (sans hooks, `SessionStart` n'arrive jamais). */
const TRUST_WATCH_MS = 60_000;
/** Ni question de confiance reconnue ni `SessionStart` après ce délai : bandeau de repli. */
const TRUST_FALLBACK_MS = 30_000;
/** Après l'envoi d'une commande `/…`, l'évènement « message envoyé » qui suit est le sien. */
const COMMAND_GRACE_MS = 2000;
/** Après une commande « silencieuse », l'écran est relu à cet intervalle… */
const CONFIRM_POLL_MS = 150;
/** …pendant ce délai pour voir la confirmation apparaître (elle s'affiche en moins d'une seconde). */
const CONFIRM_APPEAR_MS = 3000;
/** Pendant une demande de permission, l'écran est relu à cet intervalle (carte de permission). */
const PERMISSION_POLL_MS = 150;

/** Réaction de Claude Code attendue à l'écran et non reconnue à temps (bandeau de repli). */
type ReadMiss = "mode" | "model" | "trust";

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

/** L'agent travaille encore sur le dernier message : en cours, ou permission / question en attente. */
function isBusy(a: Activity | null): boolean {
  return a?.state === "running" || isAwaitingPermission(a);
}

export function TerminalView({
  sessionId,
  cwd,
  isNew,
  active,
  onClose,
  onStarted,
  focus,
  onDismissSuggestion,
  suggestionActions,
  onHandoff,
  onCheckSkill,
  lineage,
  onOpenConversation,
  onTyping,
  onReview,
  onManageReviewers,
  onOpenReview,
  onOpenReviewer,
  onAddPrompt,
  onBoard,
  sleepAfterMs = null,
  cacheAlertPercent = null,
  onMuteCacheAlert,
  permissionCards = true,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  /** Boucle automatique de review en cours : la saisie est verrouillée (ADR 0004). */
  const reviewRun = useReviewRun(sessionId);
  /** Boucle de review dont cette conversation est le reviewer (la boucle lui écrit). */
  const reviewerOf = reviewOfReviewer(useReviews(), sessionId);
  const reviewerRun = useReviewRun(reviewerOf?.authorId ?? "");
  // Lu par le terminal (abonnement créé une fois) : toujours la version à jour.
  const onTypingRef = useRef<(() => void) | undefined>(undefined);
  // Conversation fermée : le bandeau ajouté à la frappe disparaît.
  useEffect(() => () => forgetLocal(sessionId), [sessionId]);

  // ---- Hand off (voir src/handoff.ts) ----------------------------------------------------
  /** Raison pour laquelle Hand off est grisé (null : disponible). */
  const handoffReason = useHandoffBlocker(sessionId);
  const handoffPhase = useHandoffState(sessionId);
  /** Actions des bandeaux de suggestion, avec Hand off pour cette conversation. */
  const bannerActions = useMemo(
    () =>
      onHandoff
        ? {
            ...suggestionActions,
            [ACTION_HAND_OFF]: {
              run: () => {
                dismissLocal(sessionId);
                onHandoff();
              },
              disabledReason: handoffReason,
            },
          }
        : suggestionActions,
    [suggestionActions, onHandoff, handoffReason, sessionId],
  );
  const termRef = useRef<Terminal | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const [state, setState] = useState<RunState>({ kind: "starting" });
  const stateRef = useRef(state);
  stateRef.current = state;
  /** `claude` est arrêté pour la mise en veille : sa fin n'est pas une sortie à signaler. */
  const sleepingRef = useRef(false);

  // ---- Interface de conversation et terminal qui remonte --------------------------------
  const conversation = useConversation(sessionId, cwd);
  // ---- Cache expiré (règle « cache », src/cacheWarning.ts) ---------------------------------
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
  onTypingRef.current = onTyping && (() => onTyping(coldInfo()));
  // Nouvelle réponse : le bandeau de frappe n'a plus lieu d'être.
  useEffect(() => noteReply(sessionId, conversation.meta.usageAt), [sessionId, conversation.meta.usageAt]);
  /** Série de questions de Claude encore sans réponse : formulaire à la place de la zone de saisie. */
  const grill = useMemo(() => pendingRound(conversation.entries), [conversation.entries]);
  const grillMode = useGrillMode(sessionId, grill);
  const [up, setUp] = useState<TerminalUp>(null);
  /** Moment où une commande `/…` a été envoyée depuis la zone de saisie. */
  const commandSentAt = useRef(0);
  /** La commande `/…` envoyée a lancé un tour de l'agent (ce n'était pas un menu). */
  const commandTurn = useRef(false);

  // ---- Modification du dernier message (tant que Claude n'a pas commencé à répondre) ----
  /** L'agent travaille sur le dernier message (ou attend une permission pendant ce tour). */
  const [agentBusy, setAgentBusy] = useState(() => isBusy(getActivity(sessionId)));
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

  /** Fait redescendre le terminal s'il était remonté tout seul. */
  const lowerAuto = useCallback(() => {
    setUp((u) => (u === "manual" ? u : null));
  }, []);

  /** Lignes visibles de l'écran du terminal. */
  const screenLines = useCallback(() => {
    const term = termRef.current;
    if (!term) return [];
    const buf = term.buffer.active;
    const lines: string[] = [];
    for (let y = buf.viewportY; y < buf.viewportY + term.rows; y++) lines.push(buf.getLine(y)?.translateToString(true) ?? "");
    return lines;
  }, []);
  /** L'écran du terminal affiche la question de confiance du dossier. */
  const trustPromptShown = useCallback(() => TRUST_PROMPT.test(screenLines().join(" ").replace(/\s+/g, " ")), [screenLines]);

  /** Réaction attendue non reconnue à l'écran : bandeau « Ouvrir le terminal » (voir en-tête). */
  const [readMiss, setReadMiss] = useState<ReadMiss | null>(null);
  const reportReadMiss = useCallback(
    (kind: ReadMiss) => {
      console.warn(`[ClaudeManager] Réaction de Claude Code non reconnue (${kind}). Écran lu :\n${screenLines().join("\n")}`);
      setReadMiss(kind);
    },
    [screenLines],
  );
  /** Ouvre le terminal (bouton du bandeau) : le bandeau a fait son office. */
  const openTerminalFromMiss = () => {
    setReadMiss(null);
    setUp("manual");
  };

  /**
   * Boîte de confirmation ouverte par une commande « silencieuse » (« Switch model? » après
   * `/model` en cours de conversation). Cachée sous la conversation, elle avalerait le message
   * suivant (texte collé ignoré, Entrée qui valide la boîte) : elle est donc reprise dans la
   * conversation (ConfirmCard), à la place de la zone de saisie, tant qu'elle est à l'écran.
   */
  // File du Chantier : à la reprise après la limite d'utilisation, le menu de la limite est lu
  // à l'écran (voir src/modules/chantier/queueRunner.ts).
  useEffect(() => registerScreen(sessionId, screenLines), [sessionId, screenLines]);
  const [confirm, setConfirm] = useState<ConfirmPrompt | null>(null);
  const confirmWatch = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(confirmWatch.current), []);
  /** Ligne du dernier changement de modèle enregistré (`.jsonl`), lue par `watchConfirm`. */
  const modelSwitchLine = useRef<number | null>(null);
  modelSwitchLine.current = conversation.meta.modelSwitch?.line ?? null;
  /**
   * `model` : la commande est `/model …` ; sans boîte de confirmation, sa réponse (« Set model
   * to … », à l'écran ou dans le `.jsonl`) doit apparaître à temps, sinon bandeau de repli.
   * `limitMenu` : tour arrêté par la limite d'utilisation ; Claude Code ouvre son menu
   * (« Stop and wait for limit to reset »…). Non reconnu : l'écran est noté dans la console.
   */
  const watchConfirm = useCallback(
    (model: boolean, limitMenu = false) => {
      clearInterval(confirmWatch.current);
      const until = Date.now() + CONFIRM_APPEAR_MS;
      const switchLine = modelSwitchLine.current;
      let shown = false;
      let replied = false;
      confirmWatch.current = setInterval(() => {
        const lines = screenLines();
        const prompt = parseConfirmPrompt(lines);
        if (prompt) {
          shown = true;
          setConfirm((c) => (samePrompt(c, prompt) ? c : prompt));
          return;
        }
        if (model && !replied) replied = modelReplyShown(lines) || modelSwitchLine.current !== switchLine;
        if (shown || replied || Date.now() > until) {
          clearInterval(confirmWatch.current);
          setConfirm(null);
          if (model && !shown && !replied) reportReadMiss("model");
          if (limitMenu && !shown) console.warn(`[ClaudeManager] Menu de limite d'utilisation non reconnu. Écran lu :\n${screenLines().join("\n")}`);
        }
      }, CONFIRM_POLL_MS);
    },
    [screenLines, reportReadMiss],
  );
  /** Réponse à la boîte depuis la carte : touches envoyées au terminal, comme au clavier. */
  const answerConfirm = (keys: string) => {
    ptyApi.write(sessionId, keys).catch(() => {});
  };

  // Suit l'état de la conversation (hooks de Claude Code, ticket 04).
  useEffect(() => {
    let trustWatch: ReturnType<typeof setInterval> | undefined;
    const onActivity = (a: Activity | null) => {
      clearInterval(trustWatch);
      setAgentBusy(isBusy(a));
      setActivity(a);
      // Relancé ailleurs pendant la veille (boucle de review) : la conversation se réveille.
      if (a && stateRef.current.kind === "asleep") {
        sleepingRef.current = false;
        setAsleep(sessionId, false);
        setState({ kind: "running" });
      }
      if (a && isAwaitingPermission(a)) {
        // Permission ou question AskUserQuestion en carte : le terminal ne remonte qu'en repli
        // (boîte non reconnue).
        const asCard = permissionCardsRef.current && (a.kind === "permission" || askQuestions(a.request) !== null);
        if (!asCard) {
          const reason = a.kind === "question" ? "question" : "permission";
          setUp((u) => (u === "manual" ? u : reason));
        }
      } else if (a?.state === "running") {
        // Le message de la commande `/…` elle-même ne compte pas (son menu est peut-être ouvert).
        const ownCommand = a.kind === "prompt" && Date.now() - commandSentAt.current < COMMAND_GRACE_MS;
        if (ownCommand) commandTurn.current = true;
        else lowerAuto();
      } else if (a?.state === "waiting" && a.kind === "turn" && commandTurn.current) {
        // Fin du tour lancé par une commande `/…` : sa réponse s'affiche dans la conversation.
        commandTurn.current = false;
        setUp((u) => (u === "command" ? null : u));
      } else if (a?.state === "waiting" && a.kind === "error") {
        // Limite d'utilisation atteinte : Claude Code ouvre un menu. Caché sous la conversation,
        // il avalerait le premier message envoyé après la remise à zéro : il passe en carte.
        watchConfirm(false, a.detail === "rate_limit");
      } else if (a?.kind === "start" && a.event === "Launch") {
        // `claude` lancé, aucun hook encore : on guette la question de confiance du dossier à
        // l'écran (le terminal ne remonte que si elle s'affiche vraiment).
        const launchedAt = Date.now();
        let missed = false;
        trustWatch = setInterval(() => {
          if (trustPromptShown()) {
            clearInterval(trustWatch);
            setReadMiss((m) => (m === "trust" ? null : m));
            setUp((u) => (u === null ? "launch" : u));
          } else if (Date.now() > launchedAt + TRUST_WATCH_MS) clearInterval(trustWatch);
          else if (!missed && Date.now() > launchedAt + TRUST_FALLBACK_MS) {
            // Ni question reconnue ni démarrage : la question a peut-être changé de libellé.
            missed = true;
            reportReadMiss("trust");
          }
        }, TRUST_POLL_MS);
      } else if (a?.kind === "start") {
        // `SessionStart` reçu : la question de confiance est passée.
        setUp((u) => (u === "launch" ? null : u));
        setReadMiss((m) => (m === "trust" ? null : m));
      }
    };
    onActivity(getActivity(sessionId));
    const unsubscribe = subscribeActivity(sessionId, onActivity);
    return () => {
      clearInterval(trustWatch);
      unsubscribe();
    };
  }, [sessionId, lowerAuto, trustPromptShown, reportReadMiss, watchConfirm]);

  /**
   * « Arrêter » : interrompt l'agent. Pendant la rédaction d'un résumé de hand off, c'est aussi
   * l'annulation du hand off (une interruption ne déclenche aucun hook de fin de tour : sans
   * cela, le hand off attendrait indéfiniment). `cancelHandoff` interrompt lui-même l'agent.
   */
  const stop = () => {
    if (handoffPhase === "summary") cancelHandoff(sessionId);
    else sendInterrupt(sessionId).catch(() => {});
  };

  /** ✏️ sur le dernier message : interrompt l'agent et met le message dans la zone de saisie. */
  const startEdit = (m: EditableMessage) => {
    sendInterrupt(sessionId).catch(() => {});
    lowerAuto(); // une permission en attente est annulée par l'interruption
    setEditing(m);
  };

  // ---- Carte de permission (ADR 0008, voir src/permissionPrompt.ts) ---------------------
  /** Une permission attend et doit s'afficher en carte. */
  const awaitingPermission = permissionCards && state.kind === "running" && activity?.state === "waiting" && activity.kind === "permission";
  const [perm, setPerm] = useState<PermissionWatch | null>(null);
  const permRef = useRef(perm);
  permRef.current = perm;
  /** Change à chaque refus : la zone de saisie reprend le focus pour la consigne. */
  const [inputFocus, setInputFocus] = useState(0);
  useEffect(() => {
    if (!awaitingPermission) {
      setPerm(null);
      return;
    }
    setPerm({ phase: "reading", since: Date.now() });
    const timer = setInterval(() => {
      const prompt = parsePermissionPrompt(screenLines());
      setPerm((w) => (w ? stepPermissionWatch(w, prompt, Date.now()) : w));
    }, PERMISSION_POLL_MS);
    return () => clearInterval(timer);
  }, [awaitingPermission, screenLines]);
  // Boîte non reconnue à temps : repli sur le terminal, comme avant les cartes.
  const permFallback = perm?.phase === "fallback";
  useEffect(() => {
    if (permFallback) setUp((u) => u ?? "permission");
  }, [permFallback]);
  /** Clic sur une option (ou Échap : `index` null) : touches envoyées, carte en attente du hook suivant. */
  const answerPermission = (index: number | null) => {
    const w = permRef.current;
    if (w?.phase !== "shown") return;
    const negative = index === null || isNegativeOption(w.prompt.options[index]);
    const next: PermissionWatch = { phase: "answered", prompt: w.prompt, at: Date.now(), negative, misses: 0 };
    permRef.current = next; // un double clic n'envoie pas deux fois les touches
    setPerm(next);
    ptyApi.write(sessionId, index === null ? CANCEL_KEYS : answerKeys(asConfirm(w.prompt), index)).catch(() => {});
    // Refus : Claude Code attend la consigne, écrite dans la zone de saisie.
    if (negative) setInputFocus((n) => n + 1);
  };
  // ---- Carte de questions AskUserQuestion (ticket 13, voir src/questionPrompt.ts) ---------
  /** Questions de la demande en attente (null : pas une question AskUserQuestion lisible). */
  const askList = useMemo(() => (activity?.state === "waiting" && activity.kind === "question" ? askQuestions(activity.request) : null), [activity]);
  /** Identifie la demande : la notification qui suit le hook ne relance pas la carte. */
  const questionKey =
    permissionCards && state.kind === "running" && askList ? (activity?.request?.toolUseId ?? "") + JSON.stringify(askList) : null;
  const [ask, setAsk] = useState<QuestionWatch | null>(null);
  const askRef = useRef(ask);
  askRef.current = ask;
  const askListRef = useRef(askList);
  askListRef.current = askList;
  /** Change à chaque nouvelle demande : un envoi en cours pour l'ancienne s'arrête. */
  const askRun = useRef(0);
  /** Le terminal garde sa taille (voir l'ajustement au conteneur). */
  const freezeFitRef = useRef(false);
  useEffect(() => {
    if (!questionKey) {
      setAsk(null);
      return;
    }
    const run = ++askRun.current;
    setAsk({ phase: "reading", since: Date.now() });
    const timer = setInterval(() => {
      const qs = askListRef.current;
      const w = askRef.current;
      // Relue seulement en attendant l'écran, ou après l'envoi (réactivation).
      if (!qs || (w?.phase !== "reading" && w?.phase !== "sent")) return;
      const screen = parseQuestionScreen(screenLines(), qs);
      setAsk((x) => (x ? stepQuestionWatch(x, screen, Date.now()) : x));
    }, PERMISSION_POLL_MS);
    return () => {
      clearInterval(timer);
      if (askRun.current === run) askRun.current++;
    };
  }, [questionKey, screenLines]);
  // Écran non reconnu, ou écart pendant l'envoi : repli sur le terminal.
  const askFallback = ask?.phase === "fallback";
  useEffect(() => {
    if (askFallback) setUp((u) => u ?? "question");
  }, [askFallback]);
  /** « Envoyer les réponses » : touches envoyées une à une, l'écran relu après chacune. */
  const sendQuestionAnswers = async (answers: QuestionAnswer[]) => {
    const qs = askListRef.current;
    const w = askRef.current;
    if (!qs || w?.phase !== "shown") return;
    const run = askRun.current;
    const sending: QuestionWatch = { phase: "sending", other: w.other };
    askRef.current = sending; // un double clic n'envoie pas deux fois
    setAsk(sending);
    const r = await driveQuestionAnswers(
      {
        read: () => parseQuestionScreen(screenLines(), qs),
        write: (keys) => ptyApi.write(sessionId, keys),
        sleep: (ms) => new Promise((res) => setTimeout(res, ms)),
        cancelled: () => askRun.current !== run,
      },
      qs,
      answers,
    );
    if (askRun.current !== run) return;
    if (r.ok) setAsk({ phase: "sent", other: w.other, at: Date.now() });
    else {
      console.warn(`[ClaudeManager] Questions AskUserQuestion : ${r.reason}. Écran lu :\n${screenLines().join("\n")}`);
      setAsk({ phase: "fallback" });
    }
  };
  /** Échap dans la carte : refus, comme au clavier ; la zone de saisie revient avec le focus. */
  const declineQuestions = () => {
    const w = askRef.current;
    if (w?.phase !== "shown") return;
    const next: QuestionWatch = { phase: "sent", other: w.other, at: Date.now(), declined: true };
    askRef.current = next;
    setAsk(next);
    ptyApi.write(sessionId, CANCEL_KEYS).catch(() => {});
    setInputFocus((n) => n + 1);
  };

  /**
   * Boîte de permission (ou questions AskUserQuestion) encore à l'écran : un message envoyé
   * maintenant la validerait (Entrée). Rien n'est envoyé, la carte (ou le terminal) revient ;
   * le texte reste dans la zone de saisie.
   */
  const guardPermission = () => {
    const a = getActivity(sessionId);
    const qs = a?.state === "waiting" && a.kind === "question" ? askQuestions(a.request) : null;
    if (qs) {
      const screen = parseQuestionScreen(screenLines(), qs);
      if (!screen) return;
      if (permissionCards) setAsk({ phase: "shown", other: screen.kind === "question" && screen.otherRow !== null });
      else setUp((u) => u ?? "question");
      throw new Error("question pending");
    }
    if (a?.state !== "waiting" || a.kind !== "permission") return;
    const prompt = parsePermissionPrompt(screenLines());
    if (!prompt) return;
    if (permissionCards) setPerm({ phase: "shown", prompt, misses: 0 });
    else setUp((u) => u ?? "permission");
    throw new Error("permission pending");
  };
  /**
   * Boîte de Claude Code encore ouverte (menu de la limite d'utilisation, confirmation…) :
   * le texte collé serait ignoré et l'Entrée choisirait une option. Rien n'est envoyé, la
   * boîte revient en carte ; le texte reste dans la zone de saisie.
   */
  const guardConfirm = () => {
    const box = parseConfirmPrompt(screenLines());
    if (!box) return;
    setConfirm(box);
    watchConfirm(false);
    throw new Error("confirm pending");
  };

  /** `quiet` : commande dont on connaît l'effet (ex. `/model opus`), qui n'ouvre aucun menu. */
  const send = async (text: string, opts?: { quiet?: boolean }) => {
    guardPermission();
    guardConfirm();
    const review = onReview && parsePairReview(text);
    if (onReview && review) {
      await onReview(review.agent);
      return;
    }
    if (onCheckSkill && text.trim() === `/${CHECK_SKILL_COMMAND}`) {
      onCheckSkill();
      return;
    }
    if (editing) {
      await sendEditedMessage(sessionId, text, editing.text);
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
    if (isCommand && !opts?.quiet) setUp((u) => (u === "manual" ? u : "command"));
    else if (isCommand) watchConfirm(/^\/model\b/.test(text));
  };
  const terminalShown = up !== null;
  /** Carte de permission à la place de la zone de saisie (le terminal remonté montre déjà la boîte). */
  const permissionVisible = permissionCardVisible(perm) && !terminalShown;
  /** Carte de questions AskUserQuestion à la place de la zone de saisie. */
  const questionVisible = !!askList && questionCardVisible(ask) && !terminalShown;
  // Carte de permission ou de questions affichée : le terminal caché garde sa taille.
  freezeFitRef.current = permissionVisible || questionVisible;
  /** Série de questions affichée en formulaire plein espace (la conversation et le terminal sont repliés). */
  const formVisible = grillMode.showForm && !terminalShown && !confirm && !permissionVisible && !questionVisible;
  /** Confirmation de Claude Code affichée en carte (le terminal remonté la montre déjà). */
  const confirmVisible = !!confirm && !terminalShown && !permissionVisible && !questionVisible;
  const onStartedRef = useRef(onStarted);
  onStartedRef.current = onStarted;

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
      onStartedRef.current?.();
    } catch (e) {
      setState({ kind: "error", message: errorMessage(e) });
    }
  }, [sessionId, cwd, isNew]);

  // Création du terminal xterm, une seule fois par conversation ouverte.
  useEffect(() => {
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, monospace',
      fontSize: 13,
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
      ptyApi.write(sessionId, d).catch(() => {});
    });
    const resizeSub = term.onResize(({ cols, rows }) => ptyApi.resize(sessionId, cols, rows).catch(() => {}));

    let unsubscribe: (() => void) | null = null;
    let disposed = false;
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
        start();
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

  // Ajuste la taille au conteneur (fenêtre redimensionnée, onglet réaffiché).
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const refit = () => {
      if (!host.offsetParent) return; // masqué
      // Carte de permission ou de questions affichée : elle réduit la place sous la conversation ;
      // le terminal garde sa taille, sinon Claude Code redessinerait sa boîte sur quelques lignes
      // et l'écran ne serait plus lisible.
      if (freezeFitRef.current) return;
      try {
        fitRef.current?.fit();
      } catch {
        /* ignoré */
      }
    };
    const ro = new ResizeObserver(refit);
    ro.observe(host);
    if (active) refit();
    return () => ro.disconnect();
  }, [active]);

  // Le terminal affiché reçoit le clavier (sinon c'est la zone de saisie).
  useEffect(() => {
    if (active && terminalShown) termRef.current?.focus();
  }, [active, terminalShown]);

  const relaunch = () => {
    termRef.current?.reset();
    start();
  };

  // ---- Mise en veille (src/sleep.ts) ----------------------------------------------------
  /** Dernier moment où l'onglet était affiché. */
  const shownAt = useRef(Date.now());
  useEffect(() => {
    shownAt.current = Date.now();
  }, [active]);

  // Onglet inactif dont l'agent attend le prochain message : `claude` est arrêté après le délai.
  const canSleep =
    sleepAfterMs !== null &&
    !active &&
    state.kind === "running" &&
    activityDisplay(activity) === "yours" &&
    // L'agent attend un travail lancé en arrière-plan : l'arrêter le perdrait.
    !awaitsBackground(activity) &&
    !handoffPhase &&
    !reviewRun &&
    !reviewerRun;
  useEffect(() => {
    if (!canSleep || sleepAfterMs === null) return;
    const idleSince = Math.max(shownAt.current, activity?.at ?? 0);
    const timer = setTimeout(() => {
      sleepingRef.current = true;
      setAsleep(sessionId, true);
      setState({ kind: "asleep" });
      setUp(null);
      killTerminal(sessionId).catch(() => {});
      // Libère aussi l'historique du terminal ; la conversation reste lisible (`.jsonl`).
      termRef.current?.reset();
    }, Math.max(0, idleSince + sleepAfterMs - Date.now()));
    return () => clearTimeout(timer);
  }, [canSleep, sleepAfterMs, activity, sessionId]);

  // Retour sur un onglet en veille : `claude --resume`.
  useEffect(() => {
    if (active && state.kind === "asleep") start();
  }, [active, state.kind, start]);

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
          <button className="btn small" onClick={() => setUp(null)} title={t("conversation.toolbar.backToConversationTitle")}>
            <MessagesSquare size={13} /> {t("conversation.toolbar.backToConversation")}
          </button>
        ) : (
          <button className="btn small" onClick={() => setUp("manual")} title={t("conversation.toolbar.showTerminalTitle")}>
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
        {onHandoff && (
          <button
            className="btn small"
            disabled={!!handoffReason}
            onClick={onHandoff}
            title={handoffReason ?? t("conversation.toolbar.handoffTitle")}
          >
            <Handshake size={13} /> {t("conversation.toolbar.handoff")}
          </button>
        )}
        {onBoard && (
          <button className="btn small" onClick={onBoard} title={t("chantier.entry.openHint")}>
            <ClipboardList size={13} /> {t("chantier.entry.open")}
          </button>
        )}
        {upReason(up) && <span className="conv-toolbar-reason">{upReason(up)}</span>}
        {(lineage?.parent || lineage?.successor) && (
          <span className="conv-lineage">
            {lineage.parent && (
              <button className="link-btn" onClick={() => onOpenConversation?.(lineage.parent!.id)} title={t("conversation.toolbar.parentTitle")}>
                <ArrowLeft size={12} /> {parentText[0]}<em>{lineage.parent.title}</em>{parentText[1]}
              </button>
            )}
            {lineage.successor && (
              <button className="link-btn" onClick={() => onOpenConversation?.(lineage.successor!.id)} title={t("conversation.toolbar.successorTitle")}>
                {successorText[0]}<em>{lineage.successor.title}</em>{successorText[1]} <ArrowRight size={12} />
              </button>
            )}
          </span>
        )}
      </div>
      {handoffPhase && (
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
          <button className="btn small ghost" onClick={() => setReadMiss(null)} title={t("conversation.readMiss.dismiss")}>
            <X size={12} />
          </button>
        </div>
      )}
      <ReviewBanner sessionId={sessionId} onOpenConversation={onOpenConversation} onOpenReview={onOpenReview} onOpenReviewer={onOpenReviewer} />
      {onDismissSuggestion && <SuggestionBanners sessionId={sessionId} onDismiss={onDismissSuggestion} actions={bannerActions} />}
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
          onAnswer={answerPermission}
          onCancel={() => answerPermission(null)}
          onOpenTerminal={() => setUp("permission")}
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
          onOpenTerminal={() => setUp("question")}
        />
      )}
      {/* Bandeau d'activité : seulement pendant l'état « en cours » (voir ActivityBanner). */}
      {state.kind === "running" && activityDisplay(activity) === "running" && <ActivityBanner key={sessionId} sessionId={sessionId} />}
      {/* Gardée montée sous le formulaire : son brouillon reste. */}
      <div className="conv-input-slot" hidden={formVisible || confirmVisible || permissionVisible || questionVisible}>
      <ConversationInput
        enabled={state.kind === "running" && !reviewRun}
        onSend={send}
        onStop={stop}
        autoFocus={active && !terminalShown && !formVisible}
        cwd={cwd}
        sessionId={sessionId}
        editing={editing}
        onCancelEdit={() => setEditing(null)}
        onTyping={() => onTypingRef.current?.()}
        focusSignal={inputFocus}
        appCommands={appCommands(!!onReview, !!onCheckSkill)}
        onManageReviewers={onReview ? onManageReviewers : undefined}
        cacheGuard={
          // Jamais pendant un hand off ou une boucle de review (auteur ou reviewer).
          cacheAlertPercent != null && onMuteCacheAlert && !handoffPhase && !reviewRun && !reviewerRun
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

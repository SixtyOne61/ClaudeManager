// Lectures de l'écran du terminal (xterm) par TerminalView : aucune ne tourne en continu, et
// chacune n'agit sur le terminal remonté qu'à travers `upReducer` (src/terminalUp.ts).
// xterm ne signale pas qu'une boîte s'affiche : l'écran est relu à intervalle.
// - useTrustWatch : confiance dans le dossier, seulement après le lancement de `claude`
//   (évènement `Launch`), arrêtée dès que la question s'affiche, au premier hook reçu
//   (`SessionStart`…) ou après TRUST_WATCH_MS.
// - useConfirmWatch : boîte de confirmation (« Switch model? »), seulement après l'envoi d'une
//   commande « silencieuse » ou un tour arrêté par une erreur (menu de la limite d'utilisation),
//   arrêtée quand la boîte disparaît ou si elle n'est pas apparue après CONFIRM_APPEAR_MS.
//   Relue aussi une fois avant chaque envoi (`guardConfirm`).
// - usePermissionCard : seulement pendant qu'une permission attend (hook `PermissionRequest`).
// - useQuestionCard : seulement pendant qu'une question AskUserQuestion attend.
// - useReadMiss : réaction attendue non reconnue à temps, bandeau de repli (voir TerminalView).

import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch } from "react";
import { ptyApi } from "../pty";
import { getActivity, subscribeActivity, type Activity } from "../activity";
import { modelReplyShown, parseConfirmPrompt, samePrompt, type ConfirmPrompt } from "../terminalPrompt";
import { ESC } from "../screen";
import { sleep } from "../async";
import { askQuestions, driveQuestionAnswers, parseQuestionScreen, stepQuestionWatch, type QuestionAnswer, type QuestionWatch } from "../questionPrompt";
import { answerPermissionWatch, parsePermissionPrompt, stepPermissionWatch, type PermissionPrompt, type PermissionWatch } from "../permissionPrompt";
import type { UpAction } from "../terminalUp";

/** Lignes visibles de l'écran du terminal. */
export type ScreenLines = () => string[];

/** Question de confiance du dossier posée par Claude Code au démarrage (selon les versions :
 *  « Do you trust the files in this folder? », « …one you trust? », « Yes, I trust this folder »). */
const TRUST_PROMPT = /trust (the files in )?this folder|one you trust/i;
/** Entre le lancement et le hook `SessionStart`, l'écran du terminal est relu à cet intervalle… */
const TRUST_POLL_MS = 400;
/** …pendant au plus ce délai (sans hooks, `SessionStart` n'arrive jamais). */
const TRUST_WATCH_MS = 60_000;
/** Ni question de confiance reconnue ni `SessionStart` après ce délai : bandeau de repli. */
const TRUST_FALLBACK_MS = 30_000;
/** Après une commande « silencieuse », l'écran est relu à cet intervalle… */
const CONFIRM_POLL_MS = 150;
/** …pendant ce délai pour voir la confirmation apparaître (elle s'affiche en moins d'une seconde). */
const CONFIRM_APPEAR_MS = 3000;
/** Pendant une demande de permission ou une question, l'écran est relu à cet intervalle. */
const CARD_POLL_MS = 150;

/** Réaction de Claude Code attendue à l'écran et non reconnue à temps (bandeau de repli). */
export type ReadMiss = "mode" | "model" | "trust";

export interface ReadMissState {
  readMiss: ReadMiss | null;
  /** Écran journalisé dans la console de développement (motifs à mettre à jour), bandeau affiché. */
  reportReadMiss: (kind: ReadMiss) => void;
  /** Retire le bandeau ; avec `kind`, seulement s'il est pour cette réaction. */
  clearReadMiss: (kind?: ReadMiss) => void;
}

export function useReadMiss(screenLines: ScreenLines): ReadMissState {
  const [readMiss, setReadMiss] = useState<ReadMiss | null>(null);
  const reportReadMiss = useCallback(
    (kind: ReadMiss) => {
      console.warn(`[ClaudeManager] Réaction de Claude Code non reconnue (${kind}). Écran lu :\n${screenLines().join("\n")}`);
      setReadMiss(kind);
    },
    [screenLines],
  );
  const clearReadMiss = useCallback((kind?: ReadMiss) => setReadMiss((m) => (kind === undefined || m === kind ? null : m)), []);
  return { readMiss, reportReadMiss, clearReadMiss };
}

/** `claude` lancé, aucun hook encore : le terminal ne remonte que si la question de confiance s'affiche vraiment. */
export function useTrustWatch(
  sessionId: string,
  screenLines: ScreenLines,
  dispatchUp: Dispatch<UpAction>,
  { reportReadMiss, clearReadMiss }: Pick<ReadMissState, "reportReadMiss" | "clearReadMiss">,
) {
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const onActivity = (a: Activity | null) => {
      clearInterval(timer);
      if (a?.kind !== "start") return;
      if (a.event !== "Launch") {
        // `SessionStart` reçu : la question de confiance est passée.
        dispatchUp({ type: "lower", reason: "launch" });
        clearReadMiss("trust");
        return;
      }
      const launchedAt = Date.now();
      let missed = false;
      timer = setInterval(() => {
        if (TRUST_PROMPT.test(screenLines().join(" ").replace(/\s+/g, " "))) {
          clearInterval(timer);
          clearReadMiss("trust");
          dispatchUp({ type: "fallback", reason: "launch" });
        } else if (Date.now() > launchedAt + TRUST_WATCH_MS) clearInterval(timer);
        else if (!missed && Date.now() > launchedAt + TRUST_FALLBACK_MS) {
          // Ni question reconnue ni démarrage : la question a peut-être changé de libellé.
          missed = true;
          reportReadMiss("trust");
        }
      }, TRUST_POLL_MS);
    };
    onActivity(getActivity(sessionId));
    const unsubscribe = subscribeActivity(sessionId, onActivity);
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, [sessionId, screenLines, dispatchUp, reportReadMiss, clearReadMiss]);
}

/**
 * Boîte de confirmation ouverte par une commande « silencieuse » (« Switch model? » après
 * `/model` en cours de conversation) ou menu de la limite d'utilisation. Cachée sous la
 * conversation, elle avalerait le message suivant (texte collé ignoré, Entrée qui valide la
 * boîte) : elle est donc reprise dans la conversation (ConfirmCard) tant qu'elle est à l'écran.
 * `modelSwitchLine` : ligne du dernier changement de modèle enregistré (`.jsonl`).
 */
export function useConfirmWatch(screenLines: ScreenLines, modelSwitchLine: number | null, reportReadMiss: (kind: ReadMiss) => void) {
  const [confirm, setConfirm] = useState<ConfirmPrompt | null>(null);
  const timer = useRef<ReturnType<typeof setInterval>>(undefined);
  useEffect(() => () => clearInterval(timer.current), []);
  const switchLineRef = useRef(modelSwitchLine);
  switchLineRef.current = modelSwitchLine;
  /**
   * `model` : la commande est `/model …` ; sans boîte de confirmation, sa réponse (« Set model
   * to … », à l'écran ou dans le `.jsonl`) doit apparaître à temps, sinon bandeau de repli.
   * `limitMenu` : tour arrêté par la limite d'utilisation ; Claude Code ouvre son menu
   * (« Stop and wait for limit to reset »…). Non reconnu : l'écran est noté dans la console.
   */
  const watchConfirm = useCallback(
    (model: boolean, limitMenu = false) => {
      clearInterval(timer.current);
      const until = Date.now() + CONFIRM_APPEAR_MS;
      const switchLine = switchLineRef.current;
      let shown = false;
      let replied = false;
      timer.current = setInterval(() => {
        const lines = screenLines();
        const prompt = parseConfirmPrompt(lines);
        if (prompt) {
          shown = true;
          setConfirm((c) => (samePrompt(c, prompt) ? c : prompt));
          return;
        }
        if (model && !replied) replied = modelReplyShown(lines) || switchLineRef.current !== switchLine;
        if (shown || replied || Date.now() > until) {
          clearInterval(timer.current);
          setConfirm(null);
          if (model && !shown && !replied) reportReadMiss("model");
          if (limitMenu && !shown) console.warn(`[ClaudeManager] Menu de limite d'utilisation non reconnu. Écran lu :\n${screenLines().join("\n")}`);
        }
      }, CONFIRM_POLL_MS);
    },
    [screenLines, reportReadMiss],
  );
  /**
   * Boîte de Claude Code encore ouverte : le texte collé serait ignoré et l'Entrée choisirait
   * une option. Rien n'est envoyé (exception), la boîte revient en carte.
   */
  const guardConfirm = () => {
    const box = parseConfirmPrompt(screenLines());
    if (!box) return;
    setConfirm(box);
    watchConfirm(false);
    throw new Error("confirm pending");
  };
  return { confirm, watchConfirm, guardConfirm };
}

/**
 * Carte de permission (ADR 0008) : options lues à l'écran pendant que `waiting` ; boîte non
 * reconnue à temps, le terminal remonte comme avant les cartes. `onDecline` : refus, Claude
 * Code attend la consigne dans la zone de saisie.
 */
export function usePermissionCard(sessionId: string, waiting: boolean, screenLines: ScreenLines, dispatchUp: Dispatch<UpAction>, onDecline: () => void) {
  const [perm, setPerm] = useState<PermissionWatch | null>(null);
  const permRef = useRef(perm);
  permRef.current = perm;
  useEffect(() => {
    if (!waiting) {
      setPerm(null);
      return;
    }
    setPerm({ phase: "reading", since: Date.now() });
    const timer = setInterval(() => {
      const prompt = parsePermissionPrompt(screenLines());
      setPerm((w) => (w ? stepPermissionWatch(w, prompt, Date.now()) : w));
    }, CARD_POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, screenLines]);
  const fallback = perm?.phase === "fallback";
  useEffect(() => {
    if (fallback) dispatchUp({ type: "fallback", reason: "permission" });
  }, [fallback, dispatchUp]);
  /**
   * Clic sur une option (ou Échap : `index` null) : l'écran est relu, et les touches ne partent
   * que si la demande affichée y est toujours. La carte attend ensuite le hook suivant.
   */
  const answerPermission = (index: number | null) => {
    const w = permRef.current;
    if (w?.phase !== "shown") return;
    const { watch, keys } = answerPermissionWatch(w, parsePermissionPrompt(screenLines()), index, Date.now());
    permRef.current = watch; // un double clic n'envoie pas deux fois les touches
    setPerm(watch);
    if (keys === null) return;
    ptyApi.write(sessionId, keys).catch(() => {});
    if (watch.phase === "answered" && watch.negative) onDecline();
  };
  /** Boîte relue à l'écran avant un envoi : la carte revient. */
  const showPermission = (prompt: PermissionPrompt) => setPerm({ phase: "shown", prompt, misses: 0 });
  return { perm, answerPermission, showPermission };
}

/**
 * Carte de questions AskUserQuestion (ticket 13) quand `enabled` : « Envoyer » saisit les
 * réponses dans le terminal étape par étape en relisant l'écran, repli sur le terminal au
 * moindre écart. `onDecline` : refus (Échap), la zone de saisie reprend le focus.
 */
export function useQuestionCard(
  sessionId: string,
  activity: Activity | null,
  enabled: boolean,
  screenLines: ScreenLines,
  dispatchUp: Dispatch<UpAction>,
  onDecline: () => void,
) {
  /** Questions de la demande en attente (null : pas une question AskUserQuestion lisible). */
  const askList = useMemo(() => (activity?.state === "waiting" && activity.kind === "question" ? askQuestions(activity.request) : null), [activity]);
  /** Identifie la demande : la notification qui suit le hook ne relance pas la carte. */
  const questionKey = enabled && askList ? (activity?.request?.toolUseId ?? "") + JSON.stringify(askList) : null;
  const [ask, setAsk] = useState<QuestionWatch | null>(null);
  const askRef = useRef(ask);
  askRef.current = ask;
  const askListRef = useRef(askList);
  askListRef.current = askList;
  /** Change à chaque nouvelle demande : un envoi en cours pour l'ancienne s'arrête. */
  const askRun = useRef(0);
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
    }, CARD_POLL_MS);
    return () => {
      clearInterval(timer);
      if (askRun.current === run) askRun.current++;
    };
  }, [questionKey, screenLines]);
  const fallback = ask?.phase === "fallback";
  useEffect(() => {
    if (fallback) dispatchUp({ type: "fallback", reason: "question" });
  }, [fallback, dispatchUp]);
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
        sleep,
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
  /** Échap dans la carte : refus, comme au clavier. */
  const declineQuestions = () => {
    const w = askRef.current;
    if (w?.phase !== "shown") return;
    const next: QuestionWatch = { phase: "sent", other: w.other, at: Date.now(), declined: true };
    askRef.current = next;
    setAsk(next);
    ptyApi.write(sessionId, ESC).catch(() => {});
    onDecline();
  };
  /** Questions relues à l'écran avant un envoi : la carte revient. */
  const showQuestions = (other: boolean) => setAsk({ phase: "shown", other });
  return { askList, questionKey, ask, sendQuestionAnswers, declineQuestions, showQuestions };
}

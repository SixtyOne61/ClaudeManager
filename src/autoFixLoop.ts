// Boucle de correction automatique (ADR 0017, décisions dans src/autoFix.ts) : à la fin des
// vérifications d'un tour, envoie les erreurs à Claude ou s'arrête, et dit au bandeau où elle en
// est. L'état ne vit qu'ici : onglet fermé ou page rechargée, rien ne reprend seul.
//
// - registerAutoFix(id, port)       conversation ouverte (TerminalView) ; renvoie la fermeture
// - noteUserMessage(id)             message de l'utilisateur : la boucle s'arrête, le compte repart à zéro
// - noteTerminalInput(id, data)     frappe dans le terminal : message envoyé, ou commencé
// - haltAutoFix(id)                 Échap : la boucle s'arrête jusqu'au prochain message
// - interruptAutoFix(id)            « Interrompre » : arrête aussi les vérifications et le tour
// - useAutoFix(id) / isAutoFixing   correction en cours ou arrêtée, pour le bandeau
// - closeAutoFix(id)                bandeau fermé
// - awaitsTurnOutcome(id)           la fin de tour attend ses vérifications, puis la correction
// - onTurnSettled(f)                la main revient à l'utilisateur, avec l'issue (src/notify.ts)

import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { awaitsBackground, getActivity, isAgentBusy, isAwaitingPermission, onActivityChange, type Activity } from "./activity";
import { api, type TurnChecks, type TurnUnchecked } from "./api";
import { autoFixDecision, type AutoFixContext, type AutoFixStop } from "./autoFix";
import { errorsToSend, isChecking } from "./checks";
import { sendInterrupt } from "./conversation";

/** Ce que la conversation ouverte fournit, lu à la fin des vérifications. */
export interface AutoFixPort {
  /** null : conversation exclue (tâche planifiée). */
  context: () => Omit<AutoFixContext, "sent" | "activity"> | null;
  /** Rejetée si rien n'est parti (permission ou question à l'écran). */
  send: (text: string) => Promise<void>;
}

export type AutoFixView =
  | { phase: "fixing"; sent: number; max: number }
  /** `failed` : dernier échec connu, quand le tour n'a pas donné de nouveau résultat. */
  | { phase: "stopped"; cause: AutoFixStop; sent: number; failed: TurnChecks | null };

/** Issue d'une correction automatique (null : pas de correction, ou échec pas relancé). */
export type TurnOutcome = "passed" | "failed" | null;

/** Correction depuis le dernier message de l'utilisateur (objet remplacé à chacun d'eux). */
interface Loop {
  sent: number;
  /** Dernier message de l'utilisateur : le résultat d'un tour fini avant n'est plus à traiter. */
  since: number;
  /** Fin de tour déjà traitée : un seul envoi par résultat. */
  handled: number | null;
  halted: boolean;
  /** Message de l'app en cours de frappe dans le terminal. */
  typing: boolean;
  /** Le prochain tour est celui du message de l'app. */
  ownTurn: boolean;
  failed: TurnChecks | null;
  /** Texte commencé dans le terminal, pas encore envoyé. */
  terminalDraft: boolean;
}

const ports = new Map<string, AutoFixPort>();
/** Absente : aucun tour vu commencer ici (page rechargée), rien n'est envoyé. */
const loops = new Map<string, Loop>();
let views: ReadonlyMap<string, AutoFixView> = new Map();
const listeners = new Set<() => void>();
const settledListeners = new Set<(sessionId: string, outcome: TurnOutcome) => void>();
let started = false;

function show(sessionId: string, view: AutoFixView | null) {
  if (!view && !views.has(sessionId)) return;
  const next = new Map(views);
  if (view) next.set(sessionId, view);
  else next.delete(sessionId);
  views = next;
  listeners.forEach((f) => f());
}

function settle(sessionId: string, outcome: TurnOutcome) {
  settledListeners.forEach((f) => f(sessionId, outcome));
}

function outcomeOf(cause: AutoFixStop, checks: TurnChecks | null, sent: number): TurnOutcome {
  if (sent === 0) return null;
  if (cause === "passed") return "passed";
  // `unchanged` : l'échec envoyé reste entier. Sinon, seul un nouvel échec permet de le dire.
  return cause === "unchanged" || checks?.results.some((r) => r.state === "failed" || r.state === "timedOut") ? "failed" : null;
}

function begin(sessionId: string, since: number) {
  if (!ports.has(sessionId)) return;
  loops.set(sessionId, { sent: 0, since, handled: null, halted: false, typing: false, ownTurn: false, failed: null, terminalDraft: false });
  show(sessionId, null);
}

function forget(sessionId: string) {
  loops.delete(sessionId);
  show(sessionId, null);
}

function start() {
  if (started) return;
  started = true;
  onActivityChange(onActivity);
  listen<{ sessionId: string; checks: TurnChecks | null }>("turn-checks-changed", (e) => e.payload.checks && void onResult(e.payload.checks)).catch(() => {});
  listen<TurnUnchecked>("turn-unchecked", (e) => void onResult(e.payload)).catch(() => {});
}

export function registerAutoFix(sessionId: string, port: AutoFixPort): () => void {
  start();
  ports.set(sessionId, port);
  return () => {
    if (ports.get(sessionId) !== port) return;
    ports.delete(sessionId);
    forget(sessionId);
  };
}

function onActivity(sessionId: string, prev: Activity | null, next: Activity | null) {
  if (!next) return forget(sessionId);
  const loop = loops.get(sessionId);
  if (next.state === "running") {
    // Pas un début de tour : suite du même (permission accordée), ou page rechargée pendant un tour.
    if (!prev || isAgentBusy(prev)) return;
    if (loop?.ownTurn) loop.ownTurn = false;
    // L'agent reprend seul après une tâche de fond : ce n'est pas un message, le compte continue.
    else if (awaitsBackground(prev)) {
      if (views.get(sessionId)?.phase === "stopped") show(sessionId, null);
    } else begin(sessionId, next.at);
  } else if (next.kind === "error" || next.event === "Interrupt") {
    haltAutoFix(sessionId);
  }
}

async function onResult(turn: TurnChecks | TurnUnchecked) {
  const id = turn.sessionId;
  const loop = loops.get(id);
  const port = ports.get(id);
  if (!loop || !port || loop.halted || loop.handled === turn.at) return;
  if (turn.at < loop.since) {
    // Message envoyé depuis. S'il n'a pas lancé de tour (commande locale, Entrée à vide), la fin de
    // tour attend encore d'être signalée ; sinon, elle ne compte déjà plus.
    if (!("state" in turn) || !isChecking(turn)) settle(id, null);
    return;
  }
  const ctx = port.context();
  if (!ctx) return settle(id, null);
  const decision = autoFixDecision(turn, { ...ctx, draft: ctx.draft || loop.terminalDraft, sent: loop.sent, activity: getActivity(id) });
  if (!decision) return;
  loop.handled = turn.at;
  const checks = "state" in turn ? turn : null;
  const stop = (cause: AutoFixStop) => {
    show(id, { phase: "stopped", cause, sent: loop.sent, failed: checks ? null : loop.failed });
    settle(id, outcomeOf(cause, checks, loop.sent));
  };
  if (decision.action === "stop") {
    const { cause } = decision;
    // L'état de la conversation, ou le bandeau des vérifications, le dit déjà.
    if (cause === "interrupted" || cause === "error") return haltAutoFix(id);
    // Aucune correction : seule une condition d'envoi manquante est à expliquer.
    const untold = !checks || cause === "passed" || cause === "notRunnable" || cause === "disabled";
    if (loop.sent > 0 || !untold) return stop(cause);
    show(id, null);
    return settle(id, null);
  }
  const text = checks && errorsToSend(checks);
  if (!text) return;
  loop.sent++;
  loop.failed = checks;
  loop.typing = loop.ownTurn = true;
  show(id, { phase: "fixing", sent: loop.sent, max: ctx.settings.max });
  try {
    await port.send(text);
  } catch {
    // Boîte à l'écran ou terminal fermé : rien n'est parti.
    loop.sent--;
    loop.ownTurn = false;
    if (loops.get(id) === loop && !loop.halted) stop("notYours");
    return;
  } finally {
    loop.typing = false;
  }
  await api.turnChecksDismiss(id, true).catch(() => {});
  // « Interrompre » pendant la frappe : le message est parti, son tour est arrêté.
  if (loops.get(id) === loop && loop.halted) await sendInterrupt(id).catch(() => {});
}

export function noteUserMessage(sessionId: string) {
  begin(sessionId, Date.now());
}

export function noteTerminalInput(sessionId: string, data: string) {
  // Touches d'une boîte de permission ou de questions : pas un message.
  if (isAwaitingPermission(getActivity(sessionId))) return;
  if (data.endsWith("\r") && !data.startsWith("\x1b")) return noteUserMessage(sessionId);
  const loop = loops.get(sessionId);
  if (!loop) return;
  // Ctrl+C vide la zone de saisie de Claude Code. Un collage (ESC[200~) est du texte, pas une
  // touche de direction. Effacer lettre à lettre n'est pas suivi : dans le doute, rien n'est envoyé.
  if (data === "\x03") loop.terminalDraft = false;
  else if (data.startsWith("\x1b[200~") || (data >= " " && data !== "\x7f")) loop.terminalDraft = true;
}

export function haltAutoFix(sessionId: string) {
  const loop = loops.get(sessionId);
  if (loop) loop.halted = true;
  show(sessionId, null);
  settle(sessionId, null);
}

export function interruptAutoFix(sessionId: string) {
  const loop = loops.get(sessionId);
  const fixing = isAutoFixing(sessionId);
  haltAutoFix(sessionId);
  api.turnChecksCancel(sessionId).catch(() => {});
  // Pendant la frappe, c'est onResult qui interrompt, une fois le message parti.
  if (fixing && loop && !loop.typing && (loop.ownTurn || isAgentBusy(getActivity(sessionId)))) sendInterrupt(sessionId).catch(() => {});
}

export function closeAutoFix(sessionId: string) {
  if (!isAutoFixing(sessionId)) show(sessionId, null);
}

export const isAutoFixing = (sessionId: string) => views.get(sessionId)?.phase === "fixing";

/** Option active et tour suivi : le résultat des vérifications, ou leur absence, sera signalé. */
export function awaitsTurnOutcome(sessionId: string): boolean {
  const loop = loops.get(sessionId);
  return !!loop && !loop.halted && !!ports.get(sessionId)?.context()?.settings.enabled;
}

export function onTurnSettled(f: (sessionId: string, outcome: TurnOutcome) => void): () => void {
  settledListeners.add(f);
  return () => {
    settledListeners.delete(f);
  };
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

export const getAutoFix = (sessionId: string): AutoFixView | null => views.get(sessionId) ?? null;

export function useAutoFix(sessionId: string): AutoFixView | null {
  return useSyncExternalStore(subscribe, () => getAutoFix(sessionId));
}

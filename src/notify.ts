// Envoi des notifications système (voir src/notifications.ts pour les décisions, et
// GLOSSARY.md, « Notification système »). Envoyées par le backend (system_notify.rs) : rien ne
// passe par le réseau.
//
// Sous Windows, un clic ramène la fenêtre au premier plan et affiche l'onglet de la
// conversation. Sous macOS, le clic n'est pas signalé. On s'en approche : si la fenêtre reprend le focus peu après une notification envoyée alors qu'elle
// ne l'avait pas, et que la conversation est toujours dans l'état signalé, son onglet
// s'affiche. Une notification n'agit jamais sur la conversation elle-même (spec, « Rien
// d'actif sans geste »).
//
// - startNotifications(target)   suit les changements d'état ; renvoie l'arrêt
// - notifySystem(config, …)      notification hors changement d'état (file de tickets, tâche planifiée)

import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { activityDisplay, getActivity, onActivityChange, type Activity, type ActivityDisplay } from "./activity";
import { api, type Config } from "./api";
import { awaitsTurnOutcome, onTurnSettled, type TurnOutcome } from "./autoFixLoop";
import { handoffNeedsReview, isHandoffRunning } from "./handoff";
import { isAnalysing } from "./modules/skills/analysis";
import { isInReviewLoop } from "./modules/review/loop";
import { isQueueConversation } from "./modules/chantier/queueStore";
import { isRunConversation } from "./modules/scheduledTasks/store";
import { notificationBodyKey, notificationFor, notificationSettings, type NotifyContext } from "./notifications";
import { t } from "./i18n";

/** Clic sur une notification d'une conversation (contenu : son identifiant), voir system_notify.rs. */
const EVT_CLICKED = "system-notification-clicked";
/** Retour dans la fenêtre assez rapide après une notification pour y voir un clic dessus. */
const CLICK_WINDOW_MS = 20_000;

/** Ce que l'app fournit, lu au moment de chaque changement d'état (toujours à jour). */
export interface NotifyTarget {
  config: Config | null;
  /** Conversation dont l'onglet est affiché (null : vue projet, hub, recherche…). */
  activeTab: string | null;
  /** Titre affiché de la conversation, s'il est connu. */
  titleOf: (sessionId: string) => string | null;
  /** Affiche l'onglet de la conversation, s'il est ouvert. */
  openTab: (sessionId: string) => void;
}

/**
 * Notification qui ne vient pas d'un changement d'état (file de tickets du Chantier : arrêtée,
 * terminée, en attente de la limite ; tâche planifiée : compte rendu prêt, échec, attente de la limite). Même réglage général que les autres.
 */
export function notifySystem(config: Config | null, title: string, body: string) {
  if (!notificationSettings(config).enabled) return;
  // Notification refusée par le système : rien d'autre à faire.
  api.notifySystem(title, body, null).catch(() => {});
}

/** Suit les changements d'état des conversations et envoie les notifications. */
export function startNotifications(target: () => NotifyTarget | null): () => void {
  let focused = typeof document === "undefined" || document.hasFocus();
  /** Dernière notification sans retour du clic, envoyée alors que la fenêtre n'avait pas le focus. */
  let last: { sessionId: string; display: ActivityDisplay; at: number } | null = null;

  /** Fins de tour qui attendent les vérifications, puis la correction automatique. */
  const held = new Map<string, { prev: Activity | null; next: Activity | null }>();

  const win = getCurrentWindow();
  win.isFocused().then((f) => (focused = f)).catch(() => {});
  const offFocus = win
    .onFocusChanged(({ payload }) => {
      focused = payload;
      if (!payload || !last) return;
      const { sessionId, display, at } = last;
      last = null;
      if (Date.now() - at > CLICK_WINDOW_MS) return;
      if (activityDisplay(getActivity(sessionId)) === display) target()?.openTab(sessionId);
    })
    .catch(() => () => {});

  const offClick = listen<string>(EVT_CLICKED, ({ payload }) => target()?.openTab(payload)).catch(() => () => {});

  const contextOf = (tg: NotifyTarget, sessionId: string, next: Activity | null): NotifyContext => ({
    settings: notificationSettings(tg.config),
    watched: focused && tg.activeTab === sessionId,
    // Résumé de passation à relire : la main revient à l'utilisateur.
    appDriven: (isHandoffRunning(sessionId) && !handoffNeedsReview(sessionId)) || isInReviewLoop(sessionId) || isQueueConversation(sessionId) || isRunConversation(sessionId),
    // Erreur d'une tâche planifiée : son échec, ou l'attente de la limite d'utilisation, est signalé
    // par le suivi des exécutions. Suppose d'être prévenu avant ce suivi
    // (ordre des effets dans App.tsx) : après lui, l'exécution est finie et n'est plus reconnue.
    silent: isAnalysing(sessionId) || (isRunConversation(sessionId) && next?.kind === "error"),
  });

  const notify = (tg: NotifyTarget, sessionId: string, prev: Activity | null, next: Activity | null, outcome: TurnOutcome) => {
    if (!notificationFor(prev, next, contextOf(tg, sessionId, next))) return;
    const title = tg.titleOf(sessionId) ?? t("app.notification.untitled");
    const body = t(notificationBodyKey(next, outcome));
    const display = activityDisplay(next);
    api
      .notifySystem(title, body, sessionId)
      .then((clickReported) => {
        if (!clickReported && !focused) last = { sessionId, display, at: Date.now() };
      })
      .catch(() => {}); // notification refusée par le système : rien d'autre à faire
  };

  const offActivity = onActivityChange((sessionId, prev, next) => {
    // L'agent retravaille (tour de correction, message de l'utilisateur), ou conversation fermée.
    if (activityDisplay(next) !== "yours") held.delete(sessionId);
    const tg = target();
    if (!tg) return;
    // Les vérifications ne suivent qu'un `Stop` (checks/mod.rs), pas une interruption. Onglet
    // regardé ou non : cela compte quand la main revient, pas maintenant.
    const turnEnd = next?.event === "Stop" && notificationFor(prev, next, { ...contextOf(tg, sessionId, next), watched: false }) === "turnEnd";
    if (turnEnd && awaitsTurnOutcome(sessionId)) held.set(sessionId, { prev, next });
    else notify(tg, sessionId, prev, next, null);
  });

  const offSettled = onTurnSettled((sessionId, outcome) => {
    const turn = held.get(sessionId);
    held.delete(sessionId);
    const tg = target();
    if (turn && tg && activityDisplay(getActivity(sessionId)) === "yours") notify(tg, sessionId, turn.prev, turn.next, outcome);
  });

  return () => {
    offActivity();
    offSettled();
    void offFocus.then((f) => f());
    void offClick.then((f) => f());
  };
}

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
import { activityDisplay, getActivity, onActivityChange, type ActivityDisplay } from "./activity";
import { api, type Config } from "./api";
import { isHandoffRunning } from "./handoff";
import { isAnalysing } from "./modules/skills/analysis";
import { isInReviewLoop } from "./modules/review/loop";
import { isQueueConversation } from "./modules/chantier/queueStore";
import { isRunConversation } from "./modules/scheduledTasks/store";
import { notificationBodyKey, notificationFor, notificationSettings } from "./notifications";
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
 * terminée, en attente de la limite ; tâche planifiée : compte rendu prêt, échec). Même réglage général que les autres.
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

  const offActivity = onActivityChange((sessionId, prev, next) => {
    const tg = target();
    if (!tg) return;
    const kind = notificationFor(prev, next, {
      settings: notificationSettings(tg.config),
      watched: focused && tg.activeTab === sessionId,
      appDriven: isHandoffRunning(sessionId) || isInReviewLoop(sessionId) || isQueueConversation(sessionId) || isRunConversation(sessionId),
      // Erreur d'une tâche planifiée : son échec est signalé par le suivi des exécutions. La limite
      // d'utilisation n'est pas un échec : l'exécution attend. Suppose d'être prévenu avant ce suivi
      // (ordre des effets dans App.tsx) : après lui, l'exécution est finie et n'est plus reconnue.
      silent: isAnalysing(sessionId) || (isRunConversation(sessionId) && next?.kind === "error" && next.detail !== "rate_limit"),
    });
    if (!kind) return;
    const title = tg.titleOf(sessionId) ?? t("app.notification.untitled");
    const body = t(notificationBodyKey(next));
    const display = activityDisplay(next);
    api
      .notifySystem(title, body, sessionId)
      .then((clickReported) => {
        if (!clickReported && !focused) last = { sessionId, display, at: Date.now() };
      })
      .catch(() => {}); // notification refusée par le système : rien d'autre à faire
  });

  return () => {
    offActivity();
    void offFocus.then((f) => f());
    void offClick.then((f) => f());
  };
}

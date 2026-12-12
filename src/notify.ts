// Envoi des notifications système (voir src/notifications.ts pour les décisions, et
// GLOSSARY.md, « Notification système »). Plugin `tauri-plugin-notification` : rien ne passe
// par le réseau.
//
// Sous Windows et macOS, le plugin ne renvoie pas le clic sur une notification. On s'en
// approche : si la fenêtre reprend le focus peu après une notification envoyée alors qu'elle
// ne l'avait pas, et que la conversation est toujours dans l'état signalé, son onglet
// s'affiche. Une notification n'agit jamais sur la conversation elle-même (spec, « Rien
// d'actif sans geste »).
//
// - startNotifications(target)   suit les changements d'état ; renvoie l'arrêt
// - notifySystem(config, …)      notification hors changement d'état (file de tickets)

import { getCurrentWindow } from "@tauri-apps/api/window";
import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";
import { activityDisplay, getActivity, onActivityChange, type ActivityDisplay } from "./activity";
import type { Config } from "./api";
import { isHandoffRunning } from "./handoff";
import { isAnalysing } from "./modules/skills/analysis";
import { isInReviewLoop } from "./modules/review/loop";
import { isQueueConversation } from "./modules/chantier/queueStore";
import { notificationBodyKey, notificationFor, notificationSettings } from "./notifications";
import { t } from "./i18n";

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

/** Permission demandée une seule fois par lancement ; null : pas encore demandée. */
let permission: Promise<boolean> | null = null;
function allowed(): Promise<boolean> {
  permission ??= (async () => {
    if (await isPermissionGranted()) return true;
    return (await requestPermission()) === "granted";
  })().catch(() => false);
  return permission;
}

/**
 * Notification qui ne vient pas d'un changement d'état (file de tickets du Chantier : arrêtée,
 * terminée, en attente de la limite). Même réglage général que les autres.
 */
export function notifySystem(config: Config | null, title: string, body: string) {
  if (!notificationSettings(config).enabled) return;
  void allowed().then((ok) => {
    if (!ok) return;
    try {
      sendNotification({ title, body });
    } catch {
      // notification refusée par le système : rien d'autre à faire
    }
  });
}

/** Suit les changements d'état des conversations et envoie les notifications. */
export function startNotifications(target: () => NotifyTarget | null): () => void {
  let focused = typeof document === "undefined" || document.hasFocus();
  /** Dernière notification envoyée alors que la fenêtre n'avait pas le focus. */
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

  const offActivity = onActivityChange((sessionId, prev, next) => {
    const tg = target();
    if (!tg) return;
    const kind = notificationFor(prev, next, {
      settings: notificationSettings(tg.config),
      watched: focused && tg.activeTab === sessionId,
      appDriven: isHandoffRunning(sessionId) || isInReviewLoop(sessionId) || isQueueConversation(sessionId),
      silent: isAnalysing(sessionId),
    });
    if (!kind) return;
    const title = tg.titleOf(sessionId) ?? t("app.notification.untitled");
    const body = t(notificationBodyKey(next));
    const display = activityDisplay(next);
    void allowed().then((ok) => {
      if (!ok) return;
      try {
        sendNotification({ title, body });
      } catch {
        return; // notification refusée par le système : rien d'autre à faire
      }
      if (!focused) last = { sessionId, display, at: Date.now() };
    });
  });

  return () => {
    offActivity();
    void offFocus.then((f) => f());
  };
}

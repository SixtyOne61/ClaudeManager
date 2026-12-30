// Notifications système (voir GLOSSARY.md, « Notification système », et
// .scratch/conversation-vivante/issues/02) : décisions pures, sans effet. L'envoi, le suivi
// du focus de la fenêtre et le retour sur l'onglet sont dans src/notify.ts.
//
// Une conversation dont le terminal intégré tourne passe à l'état *à toi* ou *action requise*
// alors que l'utilisateur ne la regarde pas (autre onglet affiché, ou fenêtre de l'app sans le
// focus) : notification Windows / macOS. Une seule par conversation et par changement d'état.
// Pas de fin de tour pour les tours tapés par l'app elle-même (résumé de passation sauf s'il est
// à relire, boucle de review) ; *action requise* est toujours signalée, sauf pendant l'analyse de fin de
// conversation (la conversation est déjà fermée pour l'utilisateur).
// Correction automatique active : la fin de tour attend les vérifications, puis la correction
// (src/notify.ts), et le texte dit l'issue s'il y a eu correction.
//
// - notificationSettings(cfg)        réglages (tout coupé tant que la configuration n'est pas lue)
// - notificationFor(prev, next, ctx) notification à envoyer pour ce changement d'état, ou null
// - notificationBodyKey(a, outcome)  texte de la notification selon la raison de l'état et l'issue de la correction

import type { Config } from "./api";
import { activityDisplay, type Activity } from "./activity";
import type { TurnOutcome } from "./autoFixLoop";
import type { MessageKey } from "./i18n";

interface NotificationSettings {
  /** Notifications système activées. */
  enabled: boolean;
  /** Fin de tour (état *à toi*). */
  turnEnd: boolean;
  /** Permission, question ou erreur (état *action requise*). */
  actionRequired: boolean;
}

export function notificationSettings(cfg: Config | null | undefined): NotificationSettings {
  return {
    enabled: !!cfg?.notificationsEnabled,
    turnEnd: !!cfg?.notifyTurnEnd,
    actionRequired: !!cfg?.notifyActionRequired,
  };
}

/** Sorte de notification : fin de tour ou action requise. */
type NotificationKind = "turnEnd" | "action";

export interface NotifyContext {
  settings: NotificationSettings;
  /** L'utilisateur regarde la conversation : son onglet est affiché et la fenêtre a le focus. */
  watched: boolean;
  /** Tour tapé par l'app elle-même (résumé de passation, boucle de review). */
  appDriven: boolean;
  /** Conversation déjà fermée pour l'utilisateur (analyse de fin de conversation). */
  silent: boolean;
}

/**
 * Notification à envoyer quand la conversation passe de `prev` à `next`, ou null. Seule une
 * entrée dans l'état compte : rester *à toi* (notification d'inactivité après la fin du tour)
 * ou passer d'une permission à une question ne renotifie pas. Un état sans état d'avant
 * (rechargement de la fenêtre) ne notifie pas.
 */
export function notificationFor(prev: Activity | null | undefined, next: Activity | null | undefined, ctx: NotifyContext): NotificationKind | null {
  const { settings } = ctx;
  if (!settings.enabled || ctx.watched || ctx.silent || !prev) return null;
  const before = activityDisplay(prev);
  const after = activityDisplay(next);
  if (before === after) return null;
  if (after === "action") return settings.actionRequired ? "action" : null;
  // Fin de tour : seulement après un tour (pas au lancement, ni après une permission refusée).
  if (after === "yours" && before === "running" && next?.kind === "turn") return settings.turnEnd && !ctx.appDriven ? "turnEnd" : null;
  return null;
}

/** Texte de la notification (après le titre de la conversation). */
export function notificationBodyKey(a: Activity | null | undefined, outcome: TurnOutcome = null): MessageKey {
  switch (a?.kind) {
    case "permission":
      return "app.notification.permission";
    case "question":
      return "app.notification.question";
    case "error":
      return "app.notification.error";
    default:
      if (outcome) return outcome === "passed" ? "app.notification.fixed" : "app.notification.notFixed";
      return "app.notification.turnEnd";
  }
}

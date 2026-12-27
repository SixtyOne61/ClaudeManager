// Nombre de comptes rendus non lus (barre latérale et vue Tâches planifiées) ; rien s'il n'y en a pas.

import { t } from "../../i18n";
import { unreadCount } from "./runs";
import { useScheduledTasks } from "./store";

export function UnreadReports() {
  const count = unreadCount(useScheduledTasks()?.runs ?? []);
  if (count === 0) return null;
  return (
    <span className="pending-count" title={t("scheduledTasks.reports.unreadCount", { count })}>
      {count}
    </span>
  );
}

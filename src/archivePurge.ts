// Mise à la Corbeille automatique des archives anciennes (voir src-tauri/src/archive_purge.rs) :
// les conversations archivées depuis plus de N jours partent dans la Corbeille, les projets et
// hubs archivés vidés disparaissent. L'app lance la purge au démarrage, quand le réglage
// change, puis toutes les heures.

import type { Config } from "./api";
import rules from "./sharedRules.json";
import { clampInt } from "./util";

export const ARCHIVE_TRASH_DAYS_MIN = rules.archiveTrashDays.min;
export const ARCHIVE_TRASH_DAYS_MAX = rules.archiveTrashDays.max;

/** Intervalle entre deux purges. */
export const ARCHIVE_PURGE_INTERVAL_MS = 60 * 60_000;

/** Nombre de jours avant la mise à la Corbeille, borné ; `null` : réglage coupé. */
export function archiveTrashDays(config: Config | null): number | null {
  if (!config?.archiveAutoTrash) return null;
  return clampArchiveTrashDays(config.archiveTrashDays);
}

export function clampArchiveTrashDays(n: number): number {
  return clampInt(n, ARCHIVE_TRASH_DAYS_MIN, ARCHIVE_TRASH_DAYS_MAX);
}

// Mise à la Corbeille automatique des archives anciennes (voir src-tauri/src/archive_purge.rs) :
// les conversations archivées depuis plus de N jours partent dans la Corbeille, les projets et
// hubs archivés vidés disparaissent. L'app lance la purge au démarrage, quand le réglage
// change, puis toutes les heures.

import type { Config } from "./api";

export const ARCHIVE_TRASH_DAYS_DEFAULT = 15;
export const ARCHIVE_TRASH_DAYS_MIN = 1;
export const ARCHIVE_TRASH_DAYS_MAX = 3650;

/** Intervalle entre deux purges. */
export const ARCHIVE_PURGE_INTERVAL_MS = 60 * 60_000;

/** Nombre de jours avant la mise à la Corbeille, borné ; `null` : réglage coupé. */
export function archiveTrashDays(config: Config | null): number | null {
  if (!config || config.archiveAutoTrash === false) return null;
  return clampArchiveTrashDays(config.archiveTrashDays ?? ARCHIVE_TRASH_DAYS_DEFAULT);
}

export function clampArchiveTrashDays(n: number): number {
  return Math.round(Math.min(ARCHIVE_TRASH_DAYS_MAX, Math.max(ARCHIVE_TRASH_DAYS_MIN, n)));
}

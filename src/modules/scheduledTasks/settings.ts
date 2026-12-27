// Réglage du module Tâches planifiées (voir src-tauri/src/scheduled_tasks.rs) : activation
// seulement. Les tâches sont à part, dans `scheduled-tasks.json` (voir store.ts).

import type { Config } from "../../api";

export function scheduledTasksEnabled(cfg: Config | null): boolean {
  return !!cfg?.modules.scheduledTasks.enabled;
}

export function setScheduledTasksEnabled(cfg: Config, enabled: boolean): Config {
  return { ...cfg, modules: { ...cfg.modules, scheduledTasks: { ...cfg.modules.scheduledTasks, enabled } } };
}

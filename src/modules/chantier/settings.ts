// Réglages du module Chantier (voir src-tauri/src/chantier.rs et .scratch/chantier/spec.md) :
// lecture avec valeurs par défaut et modifications de la configuration.

import type { ChantierSettings, Config } from "../../api";

const DEFAULTS: ChantierSettings = { enabled: false };

/** Réglages du module Chantier (valeurs par défaut pour un vieux fichier). Désactivé par défaut. */
export function chantierSettings(cfg: Config | null): ChantierSettings {
  return { ...DEFAULTS, ...cfg?.modules?.chantier };
}

/** Le module Chantier est-il activé ? */
export function chantierEnabled(cfg: Config | null): boolean {
  return chantierSettings(cfg).enabled;
}

export function setChantierEnabled(cfg: Config, enabled: boolean): Config {
  return { ...cfg, modules: { ...cfg.modules, chantier: { ...chantierSettings(cfg), enabled } } };
}

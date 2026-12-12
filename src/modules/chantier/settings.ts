// Réglages du module Chantier (voir src-tauri/src/chantier.rs et .scratch/chantier/spec.md) :
// lecture avec valeurs par défaut et modifications de la configuration (activation, modèle
// du premier message d'un ticket lancé, options par défaut d'une file de tickets).

import type { ChantierSettings, Config, QueueOptions } from "../../api";
import { DEFAULT_QUEUE_OPTIONS } from "./queue";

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

/**
 * Modèle par défaut du premier message d'un ticket lancé (voir la spec). Comme les autres
 * textes envoyés aux conversations, il ne passe pas par la traduction.
 */
export const DEFAULT_TEMPLATE =
  "Traite le ticket `{ticket}` (spec : `{spec}`). Passe sa ligne `Status:` à `claimed` en commençant et à `done` quand il est fini.";

/** Modèle du premier message d'un ticket lancé : celui des réglages, sinon le modèle par défaut. */
export function chantierTemplate(cfg: Config | null): string {
  return chantierSettings(cfg).template?.trim() || DEFAULT_TEMPLATE;
}

/** Change le modèle (null, vide ou modèle par défaut : retour au modèle par défaut). */
export function setChantierTemplate(cfg: Config, text: string | null): Config {
  const trimmed = text?.trim();
  const template = trimmed && trimmed !== DEFAULT_TEMPLATE ? trimmed : null;
  return { ...cfg, modules: { ...cfg.modules, chantier: { ...chantierSettings(cfg), template } } };
}

/** Options par défaut d'une nouvelle file de tickets (réglages du module, sinon défauts de queue.ts). */
export function queueDefaults(cfg: Config | null): QueueOptions {
  return { ...DEFAULT_QUEUE_OPTIONS, ...chantierSettings(cfg).queue };
}

export function setQueueDefaults(cfg: Config, patch: Partial<QueueOptions>): Config {
  const settings = chantierSettings(cfg);
  return { ...cfg, modules: { ...cfg.modules, chantier: { ...settings, queue: { ...settings.queue, ...patch } } } };
}

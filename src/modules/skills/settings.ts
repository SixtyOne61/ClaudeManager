// Réglages du module Skills (voir src-tauri/src/config.rs, `SkillSettings`) : lecture et
// modifications bornées de la configuration.

import type { Config, SkillSettings } from "../../api";
import rules from "../../sharedRules.json";

export const SKILL_WINDOW_MIN = rules.skillWindowDays.min;
export const SKILL_WINDOW_MAX = rules.skillWindowDays.max;
export const SKILL_THRESHOLD_MIN = rules.skillThreshold.min;
export const SKILL_THRESHOLD_MAX = rules.skillThreshold.max;

/** Commande de Claude Manager qui termine une conversation (voir GLOSSARY.md, « Terminer »). */
export const CHECK_SKILL_COMMAND = "kill-and-check-skill";

export function skillSettings(cfg: Config): SkillSettings {
  return cfg.modules.skills;
}

/** Le module Skills est-il activé ? */
export function skillsEnabled(cfg: Config | null): boolean {
  return !!cfg?.modules.skills.enabled;
}

const clamp = (n: number, min: number, max: number) => Math.round(Math.min(max, Math.max(min, n)));

function withSkills(cfg: Config, change: (s: SkillSettings) => SkillSettings): Config {
  return { ...cfg, modules: { ...cfg.modules, skills: change(skillSettings(cfg)) } };
}

export function setSkillsEnabled(cfg: Config, enabled: boolean): Config {
  return withSkills(cfg, (s) => ({ ...s, enabled }));
}

export function setSkillWindowDays(cfg: Config, n: number): Config {
  return withSkills(cfg, (s) => ({ ...s, windowDays: clamp(n, SKILL_WINDOW_MIN, SKILL_WINDOW_MAX) }));
}

export function setSkillThreshold(cfg: Config, n: number): Config {
  return withSkills(cfg, (s) => ({ ...s, threshold: clamp(n, SKILL_THRESHOLD_MIN, SKILL_THRESHOLD_MAX) }));
}

// Écran Skills (src/components/SkillsView.tsx) : recherche et groupes par origine (fonctions
// pures). La liste vient de `list_files` (src-tauri/src/commands_list.rs).

import { normalize } from "./palette";

export type SkillOrigin = "user" | "project" | "plugin";

export interface SkillFile {
  /** `mon-skill`, `mon-plugin:revue`. */
  name: string;
  description: string;
  source: SkillOrigin;
  path: string;
  /** Dossier du fichier. */
  folder: string;
  /** Nom du plugin qui le fournit. */
  plugin: string | null;
  /** Ancienne commande (`commands/*.md`), et non un `SKILL.md`. */
  command: boolean;
  /** `false` : caché du menu `/`, seul Claude s'en sert. */
  userInvocable: boolean;
  /** Chemin de celui du même nom que Claude Code propose à sa place. */
  maskedBy: string | null;
}

const ORIGINS: SkillOrigin[] = ["user", "project", "plugin"];

/** Skills dont le nom ou la description contient chaque mot cherché (sans majuscules ni accents). */
export function searchSkills(list: SkillFile[], query: string): SkillFile[] {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return list;
  return list.filter((s) => {
    const text = normalize(`${s.name} ${s.description}`);
    return words.every((w) => text.includes(w));
  });
}

/** Groupes non vides, dans l'ordre personnel, projet, plugin ; triés par nom. */
export function groupSkills(list: SkillFile[]): { origin: SkillOrigin; skills: SkillFile[] }[] {
  return ORIGINS.map((origin) => ({
    origin,
    skills: list.filter((s) => s.source === origin).sort((a, b) => a.name.localeCompare(b.name)),
  })).filter((g) => g.skills.length > 0);
}

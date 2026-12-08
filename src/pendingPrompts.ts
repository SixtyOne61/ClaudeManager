// Prompts en attente : liste « À lancer » d'un projet (stockée dans `ProjectPrefs.pendingPrompts`).
// Chaque fonction renvoie une nouvelle configuration (à passer à `updateConfig` dans App.tsx).

import type { Config, PendingPrompt } from "./api";
import { newId } from "./util";

const EMPTY: PendingPrompt[] = [];

/** Lancement d'un prompt en cours (en mémoire, jamais enregistré) ou échoué avec son message. */
export type PromptRun = { status: "launching" } | { status: "error"; error: string };

/** Prompts en attente du projet, dans l'ordre d'affichage. */
export function pendingPromptsOf(config: Config, projectKey: string): PendingPrompt[] {
  return config.projects[projectKey]?.pendingPrompts ?? EMPTY;
}

/** Titre affiché : la première ligne non vide du texte. */
export function promptTitle(text: string): string {
  return text.split("\n").find((l) => l.trim().length > 0)?.trim() ?? "";
}

function withPrompts(config: Config, projectKey: string, change: (list: PendingPrompt[]) => PendingPrompt[]): Config {
  const prefs = config.projects[projectKey] ?? {};
  return { ...config, projects: { ...config.projects, [projectKey]: { ...prefs, pendingPrompts: change(prefs.pendingPrompts ?? []) } } };
}

/**
 * Ajoute un prompt en bas de la liste. Un texte vide ou blanc est refusé (configuration
 * inchangée). `extra` : nom de la conversation et ticket d'origine (module Chantier).
 */
export function addPendingPrompt(config: Config, projectKey: string, text: string, extra?: Pick<PendingPrompt, "name" | "chantier">): Config {
  if (!text.trim()) return config;
  return withPrompts(config, projectKey, (list) => [...list, { ...extra, id: newId(), text: text.trim() }]);
}

/** Remplace le texte d'un prompt. Un texte vide ou blanc est refusé. */
export function editPendingPrompt(config: Config, projectKey: string, id: string, text: string): Config {
  if (!text.trim()) return config;
  return withPrompts(config, projectKey, (list) => list.map((p) => (p.id === id ? { ...p, text: text.trim() } : p)));
}

/** Retire un prompt de la liste ; absent (lancement direct d'un ticket) : configuration inchangée. */
export function removePendingPrompt(config: Config, projectKey: string, id: string): Config {
  if (!pendingPromptsOf(config, projectKey).some((p) => p.id === id)) return config;
  return withPrompts(config, projectKey, (list) => list.filter((p) => p.id !== id));
}

/** Place le prompt `id` à la position de `overId`. */
export function movePendingPrompt(config: Config, projectKey: string, id: string, overId: string): Config {
  return withPrompts(config, projectKey, (list) => {
    const from = list.findIndex((p) => p.id === id);
    const to = list.findIndex((p) => p.id === overId);
    if (from < 0 || to < 0 || from === to) return list;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    return next;
  });
}

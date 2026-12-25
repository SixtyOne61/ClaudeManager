// Réglages du module Review (voir src-tauri/src/review/mod.rs et .scratch/review/spec.md) :
// lecture et modifications de la configuration.

import type { Config, ExternalDiffTool, ReviewEffort, ReviewProjectSettings, ReviewSettings, VcsKind } from "../../api";
import { clampInt } from "../../util";

export const REVIEW_MAX_ITERATIONS_MIN = 1;
export const REVIEW_MAX_ITERATIONS_MAX = 10;

/** Alias de modèle proposés pour le reviewer (`claude --model`). */
export const REVIEW_MODEL_ALIASES = ["opus", "sonnet", "haiku"];

/** Niveaux d'effort proposés pour le reviewer (`claude --effort`). */
export const REVIEW_EFFORTS: ReviewEffort[] = ["low", "medium", "high", "xhigh", "max"];

export function reviewSettings(cfg: Config): ReviewSettings {
  return cfg.modules.review;
}

export function reviewEnabled(cfg: Config | null): boolean {
  return !!cfg?.modules.review.enabled;
}

function withReview(cfg: Config, change: (s: ReviewSettings) => ReviewSettings): Config {
  return { ...cfg, modules: { ...cfg.modules, review: change(reviewSettings(cfg)) } };
}

export function setReviewEnabled(cfg: Config, enabled: boolean): Config {
  return withReview(cfg, (s) => ({ ...s, enabled }));
}

/** `null` : pitch par défaut. */
export function setReviewBasePitch(cfg: Config, pitch: string | null): Config {
  return withReview(cfg, (s) => ({ ...s, basePitch: pitch?.trim() ? pitch : null }));
}

export function setReviewMaxIterations(cfg: Config, n: number): Config {
  const v = clampInt(n, REVIEW_MAX_ITERATIONS_MIN, REVIEW_MAX_ITERATIONS_MAX);
  return withReview(cfg, (s) => ({ ...s, maxIterations: v }));
}

export function setReviewModel(cfg: Config, model: string): Config {
  return withReview(cfg, (s) => ({ ...s, model: model.trim() || null }));
}

/** `null` : pas de `--effort`, celui de Claude Code. */
export function setReviewEffort(cfg: Config, effort: ReviewEffort | null): Config {
  return withReview(cfg, (s) => ({ ...s, effort }));
}

export function reviewProject(cfg: Config, projectKey: string): ReviewProjectSettings {
  return reviewSettings(cfg).projects[projectKey] ?? {};
}

export function setReviewProject(cfg: Config, projectKey: string, change: Partial<ReviewProjectSettings>): Config {
  return withReview(cfg, (s) => {
    const next = { ...s.projects[projectKey], ...change };
    const clean: ReviewProjectSettings = {
      pitchAddition: next.pitchAddition?.trim() ? next.pitchAddition : null,
      model: next.model?.trim() || null,
      checkCommand: next.checkCommand?.trim() || null,
    };
    const projects = { ...s.projects };
    if (clean.pitchAddition || clean.model || clean.checkCommand) projects[projectKey] = clean;
    else delete projects[projectKey];
    return { ...s, projects };
  });
}

/** Le projet a-t-il des réglages de review propres (pitch, modèle, vérification, VCS forcé, outils de diff) ? */
export function hasProjectReviewConfig(cfg: Config, projectKey: string): boolean {
  const r = reviewProject(cfg, projectKey);
  const p = cfg.projects[projectKey];
  return !!(r.pitchAddition || r.model || r.checkCommand || p?.vcs || p?.externalDiffTools?.length);
}

/** Efface tous les réglages de review propres au projet (retour aux réglages globaux). */
export function clearProjectReviewConfig(cfg: Config, projectKey: string): Config {
  const c = withReview(cfg, (s) => {
    const projects = { ...s.projects };
    delete projects[projectKey];
    return { ...s, projects };
  });
  if (!c.projects[projectKey]) return c;
  return { ...c, projects: { ...c.projects, [projectKey]: { ...c.projects[projectKey], vcs: null, externalDiffTools: [] } } };
}

/** Gestionnaire de versions forcé pour un projet (`null` : détection automatique). */
export function setProjectVcs(cfg: Config, projectKey: string, vcs: VcsKind | null): Config {
  return { ...cfg, projects: { ...cfg.projects, [projectKey]: { ...cfg.projects[projectKey], vcs } } };
}

/** Outils de diff externes d'un projet, dans l'ordre (liste vide : aucun). */
export function setProjectExternalDiffTools(cfg: Config, projectKey: string, tools: ExternalDiffTool[]): Config {
  return { ...cfg, projects: { ...cfg.projects, [projectKey]: { ...cfg.projects[projectKey], externalDiffTools: tools } } };
}

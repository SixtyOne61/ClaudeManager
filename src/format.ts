// Mise en forme pour l'affichage, dans la langue de l'interface : jetons, dollars, dates,
// durées, noms de fichier et de projet.

import { locale, t } from "./i18n";
import type { Config, ProjectInfo, Tokens } from "./api";
import { isNoProjectKey } from "./scanStore";
import { totalOf } from "./usage";

/** Dernier élément d'un chemin Windows ou Unix (nom de fichier ou de dossier). */
export const baseName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** Nom affiché d'un projet, même disparu (archives) : nom personnalisé, sinon dernier dossier
 *  du chemin, sinon sa clé. « Hors projet » garde toujours ce nom. */
export function projectLabel(key: string, path: string | null | undefined, cfg: Config | null): string {
  if (isNoProjectKey(key)) return t("sidebar.noProject");
  return cfg?.projects[key]?.displayName?.trim() || (path ? baseName(path) : "") || key;
}

/** Nom affiché d'un projet : nom personnalisé, sinon dernier dossier du chemin. */
export const projectName = (p: ProjectInfo, cfg: Config | null) => projectLabel(p.key, p.path, cfg);

/** « 38 k », « 1,2 M ». */
export function formatTokens(n: number): string {
  return new Intl.NumberFormat(locale(), { notation: "compact", maximumFractionDigits: 1 }).format(n);
}

/** Infobulle détaillée d'un ensemble de jetons. */
export function tokensTitle(tk: Tokens, sub?: Tokens): string {
  const lines = [
    t("app.usage.detail.input", { tokens: formatTokens(tk.input) }),
    t("app.usage.detail.cacheWrite", { tokens: formatTokens(tk.cacheWrite) }),
    t("app.usage.detail.cacheRead", { tokens: formatTokens(tk.cacheRead) }),
    t("app.usage.detail.output", { tokens: formatTokens(tk.output) }),
  ];
  if (sub && totalOf(sub) > 0) lines.push(t("app.usage.detail.subagents", { tokens: formatTokens(totalOf(sub)) }));
  return lines.join("\n");
}

/** « 12,40 $ » / « $12.40 ». */
export function formatUsd(n: number): string {
  return new Intl.NumberFormat(locale(), { style: "currency", currency: "USD", maximumFractionDigits: n < 10 ? 2 : 0 }).format(n);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return t("common.dateUnknown");
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" }).format(d);
}

/** « à l'instant », « il y a 3 h », « hier », « il y a 5 j », puis la date. Accepte une date
 *  ISO ou un instant en millisecondes. */
export function relativeDate(at: string | number | null | undefined, nowMs = Date.now()): string {
  if (at === null || at === undefined || at === "") return "—";
  const d = new Date(at);
  if (isNaN(d.getTime())) return "—";
  const diff = (nowMs - d.getTime()) / 1000;
  if (diff < 60) return t("common.justNow");
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: "auto", style: "short" });
  if (diff < 3600) return rtf.format(-Math.floor(diff / 60), "minute");
  if (diff < 86400) return rtf.format(-Math.floor(diff / 3600), "hour");
  if (diff < 30 * 86400) return rtf.format(-Math.floor(diff / 86400), "day");
  return new Intl.DateTimeFormat(locale(), { dateStyle: "medium" }).format(d);
}

/** « 45 min », « 3 h », « 2 j » : durée arrondie (au moins une minute). */
export function formatDuration(ms: number): string {
  const min = Math.max(1, Math.round(ms / 60_000));
  if (min < 60) return t("suggestions.age.minutes", { n: min });
  const h = Math.round(min / 60);
  if (h < 48) return t("suggestions.age.hours", { n: h });
  return t("suggestions.age.days", { n: Math.round(h / 24) });
}

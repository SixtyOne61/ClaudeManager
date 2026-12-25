// Vérifications de fin de tour (voir src-tauri/src/checks/mod.rs et ADR 0013) : l'app lance les
// tests et le build du projet quand l'agent a fini un tour qui a modifié du code. Le backend
// décide et lance ; ici, l'état affiché, le réglage du projet et le message d'erreurs.
//
// - useTurnChecks(id)          vérifications à afficher dans une conversation (null : aucune)
// - errorsToSend(c)            message pour Claude, envoyé seulement au clic (null : rien à envoyer)
// - projectChecks / setProjectChecks   réglage d'un projet
// - editCheck(c, patch)        une commande changée doit être validée de nouveau

import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type Config, type ProjectCheck, type ProjectChecks, type TurnChecks } from "./api";

let checks: ReadonlyMap<string, TurnChecks> = new Map();
const listeners = new Set<() => void>();
let started = false;

function set(sessionId: string, c: TurnChecks | null) {
  const next = new Map(checks);
  if (c) next.set(sessionId, c);
  else next.delete(sessionId);
  checks = next;
  listeners.forEach((f) => f());
}

function subscribe(f: () => void) {
  if (!started) {
    started = true;
    listen<{ sessionId: string; checks: TurnChecks | null }>("turn-checks-changed", (e) => set(e.payload.sessionId, e.payload.checks)).catch(() => {});
    // Page rechargée pendant des vérifications.
    api
      .turnChecksList()
      .then((list) => list?.forEach((c) => !checks.has(c.sessionId) && set(c.sessionId, c)))
      .catch(() => {});
  }
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

export function useTurnChecks(sessionId: string): TurnChecks | null {
  return useSyncExternalStore(subscribe, () => checks.get(sessionId) ?? null);
}

/** Sortie envoyée à Claude au plus, toutes commandes comprises (en caractères). */
export const MAX_SENT_OUTPUT = 8_000;

/**
 * Séquences d'échappement et caractères de contrôle retirés : le message est collé dans le
 * terminal, où une fin de collage (ESC[201~) dans la sortie ferait taper la suite.
 */
const plain = (s: string) =>
  s
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "");

/** Bloc de code dont la clôture n'apparaît pas dans le texte. */
function fenced(text: string): string {
  const longest = Math.max(3, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}\n${text}\n${fence}`;
}

/** Message d'erreurs pour Claude (non traduit, comme les autres messages tapés par l'app). */
export function errorsToSend(c: TurnChecks): string | null {
  const failed = c.results.filter((r) => r.state === "failed" || r.state === "timedOut");
  if (failed.length === 0) return null;
  const room = Math.floor(MAX_SENT_OUTPUT / failed.length);
  const parts = failed.map((r) => {
    const place = r.dir.trim() ? ` (dans \`${r.dir.trim()}\`)` : "";
    const why = r.state === "timedOut" ? "arrêtée après 10 minutes" : r.code == null ? "processus arrêté" : `code de sortie ${r.code}`;
    const output = plain(r.output).trim().slice(-room);
    return `\`${r.command.trim()}\`${place} : ${why}.${output ? ` Fin de la sortie :\n\n${fenced(output)}` : ""}`;
  });
  return `Vérifications lancées par l'app à la fin de ton tour, en échec :\n\n${parts.join("\n\n")}\n\nCorrige ces erreurs. L'app relancera ces vérifications à la fin de ton tour si tu as modifié un fichier.`;
}

export function projectChecks(cfg: Config, projectKey: string): ProjectChecks {
  return cfg.projects[projectKey]?.checks ?? { enabled: false, items: [] };
}

export function setProjectChecks(cfg: Config, projectKey: string, change: Partial<ProjectChecks>): Config {
  const next = { ...projectChecks(cfg, projectKey), ...change };
  return { ...cfg, projects: { ...cfg.projects, [projectKey]: { ...cfg.projects[projectKey], checks: next } } };
}

/** Change une vérification. Validée pour une commande et un dossier précis : les changer retire la validation.
 *  Sans motif, elle ne serait jamais lancée : pas de validation non plus. */
export function editCheck(c: ProjectCheck, patch: Partial<ProjectCheck>): ProjectCheck {
  const next = { ...c, ...patch };
  const changed = next.command.trim() !== c.command.trim() || next.dir.trim() !== c.dir.trim();
  return { ...next, validated: next.validated && !changed && !!next.command.trim() && next.patterns.length > 0 };
}

/** « *.ts, *.tsx » → motifs (séparés par des virgules ou des espaces). */
export function parsePatterns(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
}

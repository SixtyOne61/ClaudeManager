// Vérifications de fin de tour (voir src-tauri/src/checks/mod.rs et ADR 0013) : l'app lance les
// tests et le build du projet quand l'agent a fini un tour qui a modifié du code. Le backend
// décide et lance ; ici, l'état affiché, le réglage du projet et le message d'erreurs.
//
// - useTurnChecks(id)          vérifications à afficher dans une conversation (null : aucune)
// - isChecking(c)              en cours, ou en attente d'une autre conversation du même dossier
// - errorsToSend(c)            message pour Claude, au clic ou par la correction automatique (null : rien à envoyer)
// - projectChecks / setProjectChecks   réglage d'un projet
// - editCheck(c, patch)        une commande changée doit être validée de nouveau
// - answerDrifts(cfg, …)       écarts acceptés ou refusés, à enregistrer
// - searchChecks(id, path)     secours : Claude cherche les commandes dans une nouvelle conversation

import { useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type CheckDrift, type Config, type ProjectCheck, type ProjectChecks, type TurnChecks } from "./api";
import { readWithRetry } from "./async";
import { sendWhenReady, waitForTurnEnd } from "./handoff";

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

export const isChecking = (c: TurnChecks | null) => c?.state === "waiting" || c?.state === "running";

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
  return `Vérifications lancées par l'app à la fin de ton tour, en échec :\n\n${parts.join("\n\n")}\n\nCorrige ces erreurs. Ne désactive, ne supprime et n'affaiblis aucun test pour le faire passer. Si elles ne viennent pas de ton travail, ne modifie aucun fichier et explique pourquoi. L'app relancera ces vérifications à la fin de ton tour si tu as modifié un fichier.`;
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
  const validated = next.validated && !changed && !!next.command.trim() && next.patterns.length > 0;
  // Les scripts retenus sont ceux de la commande validée.
  if (!validated) delete next.scripts;
  return { ...next, validated };
}

const sameCheck = (a: ProjectCheck, b: ProjectCheck) => a.command.trim() === b.command.trim() && a.dir.trim() === b.dir.trim();

/** Oublie le refus qui gardait suspendue une commande impossible à lancer (clé de drift.rs). */
export function liftRefusal(checks: ProjectChecks, c: ProjectCheck): ProjectChecks {
  const end = `\n${c.dir.trim()}\n${c.command.trim()}`;
  return checks.refused ? { ...checks, refused: checks.refused.filter((k) => !(k.startsWith("broken\n") && k.endsWith(end))) } : checks;
}

/** Applique un écart accepté : ajout, remplacement, nouvel essai (`broken`) ou retrait (`gone`). */
function acceptDrift(checks: ProjectChecks, d: CheckDrift): ProjectChecks {
  const { before, after } = d;
  const added = after && { ...after, validated: true };
  if (!before) return added ? { ...checks, enabled: true, items: [...checks.items.filter((c) => !sameCheck(c, added)), added] } : checks;
  if (d.kind === "broken" && !added) return liftRefusal(checks, before);
  // Les motifs de la liste ont pu être réglés à la main : gardés si la commande reste dans son dossier.
  const kept = (c: ProjectCheck) => (added && c.dir.trim() === added.dir.trim() ? { ...added, patterns: c.patterns } : added);
  return { ...checks, items: checks.items.flatMap((c) => (sameCheck(c, before) ? (kept(c) ?? []) : [c])) };
}

/** Réponse au bandeau d'écarts : ceux de `accepted` sont appliqués, les autres refusés tels quels. */
export function answerDrifts(cfg: Config, projectKey: string, drifts: CheckDrift[], accepted: ReadonlySet<string>): Config {
  let next = projectChecks(cfg, projectKey);
  for (const d of drifts) if (accepted.has(d.key)) next = acceptDrift(next, d);
  const refused = drifts.filter((d) => !accepted.has(d.key)).map((d) => d.key);
  if (refused.length > 0) next = { ...next, refused: [...new Set([...(next.refused ?? []), ...refused])] };
  // Recherche ignorée dans un projet sans liste : ne pas la proposer de nouveau.
  if (accepted.size === 0 && next.items.length === 0) next = { ...next, dismissed: true };
  return setProjectChecks(cfg, projectKey, next);
}

type SearchOutcome = { kind: "found"; count: number } | { kind: "nothing" | "unreadable" | "failed" };

/**
 * Secours « Demander à Claude » (consomme des jetons : seulement après l'accord de
 * l'utilisateur). La conversation `sessionId` vient d'être ouverte dans `path` : lui envoie la
 * consigne, attend la fin du tour, puis fait lire sa réponse. Ce qu'elle a trouvé est proposé
 * dans cette conversation, comme un écart : rien n'est lancé sans validation.
 */
export async function searchChecks(sessionId: string, path: string): Promise<SearchOutcome> {
  const abort = new AbortController();
  // Abonnement avant l'envoi : le passage « en cours » ne doit pas être manqué.
  const turn = waitForTurnEnd(sessionId, abort.signal);
  try {
    if (!(await sendWhenReady(sessionId, await api.checksSearchPrompt())) || (await turn) !== "done") return { kind: "failed" };
    const count = await readWithRetry(() => api.checksSearchResult(sessionId, path), (n) => n !== null, sessionId);
    return count === null ? { kind: "unreadable" } : count > 0 ? { kind: "found", count } : { kind: "nothing" };
  } finally {
    abort.abort();
  }
}

/** « *.ts, *.tsx » → motifs (séparés par des virgules ou des espaces). */
export function parsePatterns(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
}

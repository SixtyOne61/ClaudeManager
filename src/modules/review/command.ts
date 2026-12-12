// `/pair-review [reviewer]` tapé dans la zone de saisie (module Review) : reconnaissance de la
// commande et du reviewer spécialisé demandé (voir .scratch/reviewers-specialises/spec.md), et
// logique du menu des reviewers qui s'ouvre après `/pair-review `.

import { api, reviewerAgentUsable, type ReviewerAgent } from "../../api";
import { filterSlashCommands } from "../../slashCommands";

/** Commande `/pair-review` reconnue. `agent` : nom du reviewer spécialisé, null : pitch de base. */
export interface PairReviewCommand {
  agent: string | null;
}

/**
 * `/pair-review` seul, ou suivi d'un nom de reviewer (espaces autour ignorés, nom gardé tel
 * quel). Autre texte : null (envoyé à Claude Code). Un nom qui n'est pas un reviewer possible
 * est refusé au lancement, avec la liste des noms.
 */
export function parsePairReview(text: string): PairReviewCommand | null {
  const m = /^\/pair-review(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  const agent = (m[1] ?? "").trim();
  return { agent: agent || null };
}

// ---- Menu des reviewers (src/modules/review/ReviewerMenu.tsx) ------------------------------

/**
 * Le texte saisi ouvre-t-il le menu des reviewers ? Oui si ce qui précède le curseur est
 * `/pair-review ` suivi d'un nom en cours de frappe (sans autre espace). Renvoie le nom tapé
 * (éventuellement vide), sinon null.
 */
export function reviewerQuery(text: string, caret: number = text.length): string | null {
  const m = /^\/pair-review[ \t]+(\S*)$/.exec(text.slice(0, caret));
  return m ? m[1] : null;
}

/**
 * Texte après un choix dans le menu, le curseur étant à `caret` : `/pair-review <nom> ` (l'espace
 * final ferme le menu, comme après un choix dans le menu `/`), ou `/pair-review` seul pour le
 * reviewer par défaut (`name` null). La suite éventuelle du texte est gardée. Le curseur va à la
 * fin de la commande.
 */
export function applyReviewerPick(text: string, caret: number, name: string | null): { text: string; caret: number } {
  const head = name ? `/pair-review ${name} ` : "/pair-review";
  const rest = text.slice(caret).replace(/^[ \t]+/, "");
  if (!rest) return { text: head, caret: head.length };
  const sep = head.endsWith(" ") ? "" : " ";
  return { text: head + sep + rest, caret: head.length };
}

/** Ligne du menu des reviewers. */
export type ReviewerMenuItem =
  /** Pitch de base du module (`/pair-review` seul). */
  | { kind: "default" }
  | { kind: "agent"; agent: ReviewerAgent }
  /** Dernière ligne : « Gérer les reviewers… » (ou « Créer un reviewer… » s'il n'y en a aucun). */
  | { kind: "manage"; create: boolean };

/**
 * Lignes du menu pour la saisie `query` : « Par défaut » en tête (seulement sans saisie, pour
 * qu'Entrée complète le premier reviewer trouvé), les reviewers utilisables filtrés comme le
 * menu `/`, puis la ligne de gestion.
 */
export function reviewerMenuItems(agents: ReviewerAgent[], query: string): ReviewerMenuItem[] {
  const usable = agents.filter(reviewerAgentUsable);
  const items: ReviewerMenuItem[] = [];
  if (!query) items.push({ kind: "default" });
  for (const agent of filterSlashCommands(usable, query)) items.push({ kind: "agent", agent });
  items.push({ kind: "manage", create: usable.length === 0 });
  return items;
}

/** Dernière liste connue, par dossier : affichée tout de suite à l'ouverture du menu. */
const cache = new Map<string, ReviewerAgent[]>();

export function cachedReviewerAgents(cwd: string | null): ReviewerAgent[] | undefined {
  return cache.get(cwd ?? "");
}

/** Relit la liste auprès du backend (à chaque ouverture du menu) et met le cache à jour. */
export async function loadReviewerAgents(cwd: string | null): Promise<ReviewerAgent[]> {
  const list = await api.listReviewerAgents(cwd);
  cache.set(cwd ?? "", list);
  return list;
}

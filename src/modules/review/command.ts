// `/pair-review [reviewer]` tapé dans la zone de saisie (module Review) : reconnaissance de la
// commande et du reviewer spécialisé demandé (voir .scratch/reviewers-specialises/spec.md).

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

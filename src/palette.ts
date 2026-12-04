// Palette de commandes (Ctrl+K) : type des commandes et classement flou (fonctions pures).
//
// Chaque mot de la recherche doit se retrouver, lettres dans l'ordre, dans le libellé ou
// l'indication de la commande (sans tenir compte des majuscules ni des accents). Le score
// favorise les lettres consécutives, les débuts de mot et le libellé ; à score égal, l'ordre
// de la liste reçue est gardé (conversations ouvertes, actions, conversations récentes, projets).

export type CommandKind = "conversation" | "project" | "action";

export interface Command {
  id: string;
  label: string;
  /** Texte secondaire affiché à droite (projet d'une conversation, raccourci…), cherché aussi. */
  hint?: string;
  kind: CommandKind;
  /** Badge (ex. « ouverte » pour une conversation dans un onglet). */
  badge?: string;
  run: () => void;
}

/** Minuscules, sans accents. */
export function normalize(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

const isWordChar = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);

/**
 * Score d'un mot cherché (déjà normalisé, sans espace) dans un texte normalisé : null si ses
 * lettres ne s'y retrouvent pas dans l'ordre. Chaque position de départ possible est essayée
 * (correspondance gloutonne ensuite), la meilleure est gardée.
 */
export function fuzzyScore(word: string, text: string): number | null {
  if (!word) return 0;
  let best: number | null = null;
  for (let start = text.indexOf(word[0]); start !== -1; start = text.indexOf(word[0], start + 1)) {
    let score = 0;
    let prev = -1;
    let ti = start;
    let ok = true;
    for (let qi = 0; qi < word.length; qi++) {
      const at = text.indexOf(word[qi], ti);
      if (at === -1) {
        ok = false;
        break;
      }
      score += 1;
      if (prev !== -1 && at === prev + 1) score += 3;
      else if (prev !== -1) score -= Math.min(3, (at - prev - 1) * 0.2);
      if (!isWordChar(text[at - 1])) score += 4;
      prev = at;
      ti = at + 1;
    }
    if (!ok) break; // plus loin, les lettres manqueront aussi
    if (start === 0) score += 2;
    if (best === null || score > best) best = score;
  }
  return best;
}

/** Score d'une commande pour une recherche (null : écartée). */
export function commandScore(query: string, c: Pick<Command, "label" | "hint">): number | null {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  const label = normalize(c.label);
  const hint = normalize(c.hint ?? "");
  let total = 0;
  for (const w of words) {
    const inLabel = fuzzyScore(w, label);
    const inHint = hint ? fuzzyScore(w, hint) : null;
    if (inLabel === null && inHint === null) return null;
    total += Math.max(inLabel ?? -Infinity, inHint === null ? -Infinity : inHint * 0.6);
  }
  // Texte exact dans le libellé : en tête.
  if (label.includes(words.join(" "))) total += 5;
  return total - label.length * 0.01;
}

/** Commandes qui correspondent, les meilleures d'abord (ordre reçu à score égal). */
export function rankCommands<T extends Pick<Command, "label" | "hint">>(commands: T[], query: string, limit = Infinity): T[] {
  if (!query.trim()) return commands.slice(0, limit);
  return commands
    .map((c, i) => ({ c, i, s: commandScore(query, c) }))
    .filter((x): x is { c: T; i: number; s: number } => x.s !== null)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.c);
}

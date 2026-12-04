// Modèles de Claude : libellé lisible, fenêtre de contexte et identifiant, à partir des noms
// qu'écrit Claude Code (`.jsonl`, sortie de `/model`). Fonctions pures, testées dans
// `src/__tests__/models.test.ts`.

/** « claude-opus-5-5 » → « Opus 5.5 », « claude-opus-5[1m] » → « Opus 5 (1M) ». */
export function modelLabel(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[1m\])?$/i.exec(id);
  if (!m) return id.replace(/^claude-/, "");
  const family = m[1][0].toUpperCase() + m[1].slice(1);
  return `${family} ${m[2]}${m[3] ? "." + m[3] : ""}${m[4] ? " (1M)" : ""}`;
}

/**
 * Fenêtre de contexte (en jetons) quand la ligne d'état ne l'a pas encore donnée, d'après la
 * documentation de l'API Claude (tableau des modèles, novembre 2026) : 1 M pour Fable / Mythos, Opus et Sonnet à partir de 4.6, Haiku à
 * partir de 5 ; 200 k pour les modèles plus anciens (Haiku 4.5, Opus / Sonnet 4.5…) ; 1 M pour
 * une variante `[1m]`. Inconnue : null (le pourcentage n'est pas affiché).
 */
export function contextWindow(id: string): number | null {
  if (/\[1m\]$/i.test(id)) return 1_000_000;
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/i.exec(id);
  if (!m) return null;
  const family = m[1].toLowerCase();
  const version = Number(m[2]) + (m[3] ? Number(m[3]) / 10 : 0);
  switch (family) {
    case "fable":
    case "mythos":
      return 1_000_000;
    case "opus":
    case "sonnet":
      return version >= 4.6 ? 1_000_000 : version >= 4 ? 200_000 : null;
    case "haiku":
      return version >= 5 ? 1_000_000 : version >= 4 ? 200_000 : null;
    default:
      return null;
  }
}

/** « Sonnet 5.5 (1M context) » → « claude-sonnet-5-5[1m] » (pour la fenêtre de contexte). */
export function modelIdFromName(name: string): string | null {
  const m = /^([A-Za-z]+) (\d+)(?:\.(\d+))?( \(1M.*\))?$/.exec(name.trim());
  if (!m) return null;
  return `claude-${m[1].toLowerCase()}-${m[2]}${m[3] ? "-" + m[3] : ""}${m[4] ? "[1m]" : ""}`;
}

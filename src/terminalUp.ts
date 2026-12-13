// Terminal affiché par-dessus la conversation (TerminalView) : qui l'a fait remonter, et
// quand il redescend. Les transitions sont réunies ici pour que les lectures de l'écran
// (src/components/terminalWatches.ts) ne réécrivent pas chacune leur règle.

/** Raisons pour lesquelles le terminal remonte tout seul. */
export type AutoUp = "permission" | "question" | "command" | "launch";

/**
 * Pourquoi le terminal est affiché par-dessus la conversation (null : conversation affichée).
 * `manual` : « Voir le terminal », il ne redescend que sur demande.
 */
export type TerminalUp = null | "manual" | AutoUp;

export type UpAction =
  /** Choix de l'utilisateur (barre d'outils, bouton d'une carte ou d'un bandeau), ou mise en veille. */
  | { type: "set"; up: TerminalUp }
  /** Remonte pour cette raison, sauf si l'utilisateur l'a ouvert lui-même. */
  | { type: "raise"; reason: AutoUp }
  /** Remonte seulement s'il est caché (repli d'une carte, question de confiance). */
  | { type: "fallback"; reason: AutoUp }
  /** Redescend s'il était remonté tout seul ; avec `reason`, seulement pour cette raison. */
  | { type: "lower"; reason?: AutoUp };

export function upReducer(up: TerminalUp, a: UpAction): TerminalUp {
  switch (a.type) {
    case "set":
      return a.up;
    case "raise":
      return up === "manual" ? up : a.reason;
    case "fallback":
      return up ?? a.reason;
    case "lower":
      return up === "manual" || (a.reason !== undefined && up !== a.reason) ? up : null;
  }
}

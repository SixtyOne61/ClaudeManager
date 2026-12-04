// Poids du contexte de départ d'un projet (voir .scratch/couts-tokens, ticket 03) : fonction pure.
//
// Le poids de départ d'une conversation (`SessionInfo.startTokens`, lu par le scan) est ce que
// relit sa première réponse : prompt système, CLAUDE.md, outils MCP, skills, premier message.
// Le projet affiche la médiane des 10 dernières conversations qui en ont un.

import type { SessionInfo } from "./api";

/** Nombre de conversations récentes prises en compte. */
export const START_WEIGHT_SAMPLE = 10;

/**
 * Médiane (`tokens`) des poids de départ des `START_WEIGHT_SAMPLE` conversations les plus
 * récemment créées (sans poids connu : ignorées), et leur nombre (`count`). Null si aucune n'en a.
 */
export function startWeight(sessions: readonly SessionInfo[]): { tokens: number; count: number } | null {
  const recent = sessions
    .filter((s) => !s.provisional && (s.startTokens ?? 0) > 0)
    .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""))
    .slice(0, START_WEIGHT_SAMPLE)
    .map((s) => s.startTokens as number)
    .sort((a, b) => a - b);
  if (recent.length === 0) return null;
  const mid = Math.floor(recent.length / 2);
  const tokens = recent.length % 2 ? recent[mid] : Math.round((recent[mid - 1] + recent[mid]) / 2);
  return { tokens, count: recent.length };
}

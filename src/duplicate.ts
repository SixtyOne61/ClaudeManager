// « Dupliquer » une conversation (ticket conversation-vivante 09) : la copie est lancée par
// `claude --resume <source> --fork-session --session-id <id>` (voir `fork_session_args` dans
// pty.rs), rangée dans la section de l'originale juste après elle (`putConversationAfter`
// dans sections.ts) et affichée juste sous l'originale.
//
// Affichage (fonction pure `arrangeCopies`, appliquée aux conversations de chaque projet) :
// - la copie suit directement l'originale dans la liste reçue du scan ; les listes triées par
//   date (tri stable) la gardent donc sous l'originale tant qu'elles ont la même date (la copie
//   reprend l'historique de l'originale), puis la placent selon sa propre activité ;
// - titre « <titre> (copie) » tant que Claude Code ne lui en donne pas un autre que celui de
//   l'originale (même titre repris dans le fichier copié, ou pas encore de titre).
//
// Les copies sont connues de cette session de l'app seulement (pas enregistrées).

import type { SessionInfo } from "./api";

export interface CopyInfo {
  /** Conversation dupliquée. */
  sourceId: string;
  /** Titre de l'originale au moment de la copie. */
  sourceTitle: string;
  /** Titre affiché de la copie : « <titre> (copie) ». */
  title: string;
}

/** Copie dont le titre a été remplacé : l'objet d'origine et le résultat, pour garder le même objet d'un rendu à l'autre. */
export type CopyTitleCache = Map<string, { from: SessionInfo; out: SessionInfo }>;

/** La copie n'a pas encore de titre à elle : celui de l'originale, ou aucun. */
const needsCopyTitle = (s: SessionInfo, copy: CopyInfo) => s.titleSource === "none" || s.title === copy.sourceTitle;

/**
 * Conversations d'un projet avec les copies placées juste après leur originale et titrées
 * « (copie) ». Renvoie la même liste si rien ne change ; `cache` garde les objets retitrés.
 */
export function arrangeCopies(sessions: SessionInfo[], copies: ReadonlyMap<string, CopyInfo>, cache: CopyTitleCache): SessionInfo[] {
  if (copies.size === 0 || !sessions.some((s) => copies.has(s.id))) return sessions;
  let changed = false;
  const titled = sessions.map((s) => {
    const copy = copies.get(s.id);
    if (!copy || !needsCopyTitle(s, copy) || s.title === copy.title) return s;
    const hit = cache.get(s.id);
    const out = hit && hit.from === s ? hit.out : { ...s, title: copy.title };
    cache.set(s.id, { from: s, out });
    changed = true;
    return out;
  });
  // Chaque copie juste après son originale (si l'originale est dans la liste).
  const result: SessionInfo[] = [];
  const placed = new Set<string>();
  const ids = new Set(titled.map((s) => s.id));
  const place = (s: SessionInfo) => {
    if (placed.has(s.id)) return;
    placed.add(s.id);
    result.push(s);
    for (const c of titled) if (copies.get(c.id)?.sourceId === s.id) place(c);
  };
  for (const s of titled) {
    const copy = copies.get(s.id);
    if (copy && ids.has(copy.sourceId) && copy.sourceId !== s.id) continue; // placée avec son originale
    place(s);
  }
  if (!changed && result.every((s, i) => s === sessions[i])) return sessions;
  return result;
}

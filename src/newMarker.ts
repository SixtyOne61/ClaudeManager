// Ligne « Nouveau » de la vue conversation (comme Claude Desktop) : en revenant sur une
// conversation, elle sépare ce qu'on avait déjà vu de ce qui est arrivé depuis.
//
// « Vu » = dernière ligne du `.jsonl` affichée pendant que la conversation était visible
// (onglet actif, fenêtre au premier plan, vue conversation affichée). Gardé d'une session de
// l'app à l'autre dans le localStorage.

import { useEffect, useRef, useState } from "react";
import type { ClaudeItem, ConversationBlock, ConversationEntry } from "./conversation";

// ---- Dernière ligne vue, par conversation ------------------------------------------------

const STORE_KEY = "lastSeenLines";
/** Au-delà, les conversations vues le moins récemment sont oubliées. */
const STORE_MAX = 500;

let store: Map<string, number> | null = null;

function load(): Map<string, number> {
  if (store) return store;
  store = new Map();
  try {
    const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? "[]");
    if (Array.isArray(raw)) for (const [k, v] of raw) if (typeof k === "string" && typeof v === "number") store.set(k, v);
  } catch {
    /* valeur illisible : on repart de zéro */
  }
  return store;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify([...load()]));
    } catch {
      /* stockage plein ou indisponible : la ligne « Nouveau » ne survivra pas au redémarrage */
    }
  }, 500);
}

export function lastSeen(sessionId: string): number | null {
  return load().get(sessionId) ?? null;
}

export function markSeen(sessionId: string, line: number) {
  const m = load();
  if (m.get(sessionId) === line) return;
  m.delete(sessionId); // remis à la fin : ordre = vu le plus récemment
  m.set(sessionId, line);
  while (m.size > STORE_MAX) m.delete(m.keys().next().value!);
  save();
}

// ---- Position de la ligne ----------------------------------------------------------------

/** Dernière ligne lue, ou null s'il n'y a rien. */
export function lastLine(entries: ConversationEntry[]): number | null {
  let max: number | null = null;
  for (const e of entries) if (max == null || e.line > max) max = e.line;
  return max;
}

/**
 * Première ligne arrivée après `seen`. Le résultat d'une action déjà vue ne compte pas : il
 * se range sous son appel, plus haut.
 */
export function firstNewLine(entries: ConversationEntry[], seen: number): number | null {
  let first: number | null = null;
  for (const e of entries) if (e.kind !== "toolResult" && e.line > seen && (first == null || e.line < first)) first = e.line;
  return first;
}

function itemLines(it: ClaudeItem): number[] {
  return it.kind === "actions" ? it.actions.map((a) => a.tool.line) : [it.entry.line];
}

function blockLines(b: ConversationBlock): number[] {
  return b.kind === "claude" ? b.items.flatMap(itemLines) : [b.entry.line];
}

/** Où dessiner la ligne : avant le bloc `block`, ou avant l'élément `item` de ce tour de Claude. */
export interface MarkerPosition {
  block: number;
  item: number | null;
}

/**
 * Place de la ligne « Nouveau » pour la première ligne nouvelle `line` : avant le premier
 * bloc qui commence à partir d'elle, ou, si elle tombe au milieu d'un tour de Claude (réponse
 * en cours quand on est parti), avant le premier élément nouveau de ce tour. Un groupe
 * d'actions qui a seulement reçu de nouvelles actions est marqué en entier.
 */
export function markerPosition(blocks: ConversationBlock[], line: number): MarkerPosition | null {
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const lines = blockLines(b);
    if (lines.length === 0) continue;
    if (lines[0] >= line) return { block: i, item: null };
    if (b.kind !== "claude" || !lines.some((l) => l >= line)) continue;
    const j = b.items.findIndex((it) => itemLines(it).some((l) => l >= line));
    return { block: i, item: j <= 0 ? null : j };
  }
  return null;
}

// ---- Hook -------------------------------------------------------------------------------

/** La fenêtre de l'app est au premier plan. */
export function useWindowFocused(): boolean {
  const [focused, setFocused] = useState(() => document.hasFocus());
  useEffect(() => {
    const on = () => setFocused(true);
    const off = () => setFocused(false);
    window.addEventListener("focus", on);
    window.addEventListener("blur", off);
    return () => {
      window.removeEventListener("focus", on);
      window.removeEventListener("blur", off);
    };
  }, []);
  return focused;
}

/**
 * Première ligne nouvelle à marquer, ou null.
 *
 * - En revenant sur la conversation (`shown` passe à vrai), ce qui est arrivé depuis la
 *   dernière ligne vue est marqué. Rien de nouveau : la ligne d'avant disparaît, sauf si on
 *   revient seulement dans la fenêtre (`focused`) : elle reste jusqu'à ce qu'on lise ailleurs.
 * - Pendant qu'on regarde, la ligne ne bouge pas ; elle disparaît quand un message de
 *   l'utilisateur arrive (on a répondu : on a lu).
 * - Première ouverture d'une conversation jamais vue : pas de ligne.
 */
export function useNewMarker(sessionId: string | null, entries: ConversationEntry[], loaded: boolean, shown: boolean, focused: boolean): number | null {
  const [marker, setMarker] = useState<number | null>(null);
  const visible = shown && focused;
  /** Retour sur la conversation pas encore traité (attend la première lecture du fichier). */
  const pending = useRef<{ seen: number | null; tabSwitch: boolean } | null>(null);
  const wasShown = useRef(false);
  const wasVisible = useRef(false);
  /** Dernière ligne quand la ligne « Nouveau » a été posée. */
  const frozenLast = useRef<number | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    if (visible && !wasVisible.current) pending.current = { seen: lastSeen(sessionId), tabSwitch: !wasShown.current };
    wasShown.current = shown;
    wasVisible.current = visible;
    if (!visible || !loaded) return;

    const last = lastLine(entries);
    const p = pending.current;
    if (p) {
      pending.current = null;
      const first = p.seen == null ? null : firstNewLine(entries, p.seen);
      if (first != null) {
        setMarker(first);
        frozenLast.current = last;
      } else if (p.tabSwitch) setMarker(null);
    } else if (marker != null && frozenLast.current != null) {
      // Message de l'utilisateur arrivé pendant qu'on regarde : il a lu.
      if (entries.some((e) => e.kind === "user" && !e.command && e.line > frozenLast.current!)) setMarker(null);
    }
    if (last != null) markSeen(sessionId, last);
  }, [sessionId, entries, loaded, shown, visible, marker]);

  return marker;
}

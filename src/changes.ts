// Changements d'une conversation (voir GLOSSARY.md et src-tauri/src/changes.rs) : ouverture de
// leur fenêtre (src/components/ChangesWindow.tsx) et textes de ses listes.
//
// - useVcsKind(dossier)          gestionnaire de versions du dossier
// - useHasChanges(dossier)       la conversation de ce dossier peut avoir des Changements (git, p4)
// - openChangesWindow(…)         une fenêtre par conversation, `?changes=<id>`, sur un tour ou en entier
// - onChangesScope(id, f)        étendue demandée à la fenêtre alors qu'elle était déjà ouverte
// - changesWindowTarget()        conversation affichée, si la page est une fenêtre de Changements
// - byOrigin(fichiers)           sépare les fichiers d'origine incertaine
// - readState(fichier, choix)    lu, modifié depuis sa lecture, ou pas lu
// - nextUnread(fichiers, …)      fichier à lire après un autre
// - sameDiffs(avant, après)    les deux lectures montrent les mêmes changements
// - placeReasons(lignes, blocs)  où afficher la raison de chaque bloc dans un diff
// - blocksOf(lignes)             blocs affichés d'un diff, et la ligne où placer leur note
// - showPassage(id, passage)     montre un passage de la conversation dans la fenêtre principale
// - onShowPassage(f)             passage demandé par une fenêtre de Changements
// - turnLabel(tour)              un tour dans la liste « Étendue »
// - useChangedTurns(id, …)       tours à signaler sous leur réponse (git seulement)
// - placeTurns(blocs, tours)     où afficher leur ligne dans la conversation
// - turnLineText(totaux)         texte de cette ligne

import { useEffect, useMemo, useState } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { getActivity, isAgentBusy, subscribeActivity } from "./activity";
import { api, type ChangeBlock, type ChangedFile, type VcsFileDiff, type ChangeReason, type Changes, type ChangesStats, type ChangesTurn, type VcsKind } from "./api";
import { openAppWindow, showMainWindow } from "./appWindow";
import type { ConversationBlock } from "./conversation";
import type { DiffRow } from "./diff";
import { locale, t } from "./i18n";
import { itemLines } from "./newMarker";

export interface ChangesTarget {
  sessionId: string;
  /** Dossier de la conversation. */
  cwd: string;
  title: string;
  /** Tour affiché à l'ouverture ; null : toute la conversation. */
  turn: number | null;
}

const EVT_SCOPE = "changes-scope";
type Scope = Pick<ChangesTarget, "sessionId" | "turn">;

export async function openChangesWindow({ sessionId, cwd, title, turn }: ChangesTarget): Promise<void> {
  const params = { changes: sessionId, cwd, title, ...(turn === null ? {} : { turn: String(turn) }) };
  const wasOpen = await openAppWindow(`changes-${sessionId}`, params, t("changes.windowTitle", { title }));
  if (wasOpen) await emit(EVT_SCOPE, { sessionId, turn } satisfies Scope);
}

export function onChangesScope(sessionId: string, f: (turn: number | null) => void): () => void {
  const unlisten = listen<Scope>(EVT_SCOPE, (e) => {
    if (e.payload.sessionId === sessionId) f(e.payload.turn);
  });
  return () => void unlisten.then((off) => off());
}

export function changesWindowTarget(): ChangesTarget | null {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get("changes");
  if (!sessionId) return null;
  return { sessionId, cwd: params.get("cwd") ?? "", title: params.get("title") ?? "", turn: Number(params.get("turn")) || null };
}

/** Dernière réponse connue par dossier, affichée en attendant la nouvelle. */
const known = new Map<string, VcsKind>();

/** Attente avant de redétecter un dossier après un échec. */
const VCS_RETRY_MS = 15_000;

/**
 * Détecte le gestionnaire de versions de `cwd`. Échec (git ou p4 ne répond pas à temps) : la
 * dernière vraie réponse, sinon rejetée ; un échec n'est jamais retenu.
 */
export async function detectVcsKind(cwd: string): Promise<VcsKind> {
  try {
    const { kind } = await api.vcsDetect(cwd);
    known.set(cwd, kind);
    return kind;
  } catch (e) {
    const last = known.get(cwd);
    if (last) return last;
    throw e;
  }
}

/** Appelle `onKnown` dès que le gestionnaire de versions de `cwd` est connu ; réessaie jusque-là. Renvoie l'arrêt. */
export function watchVcsKind(cwd: string, onKnown: () => void): () => void {
  let live = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = () =>
    void detectVcsKind(cwd).then(
      () => live && onKnown(),
      () => {
        if (live) timer = setTimeout(attempt, VCS_RETRY_MS);
      },
    );
  attempt();
  return () => {
    live = false;
    clearTimeout(timer);
  };
}

/** `undefined` : pas encore connu. */
export function useVcsKind(cwd: string | null | undefined): VcsKind | undefined {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!cwd) return;
    // Redessiné même si la réponse est déjà connue : un autre composant, démonté depuis, a pu la
    // recevoir après l'affichage de celui-ci.
    return watchVcsKind(cwd, () => redraw((n) => n + 1));
  }, [cwd]);
  return cwd ? known.get(cwd) : undefined;
}

export function useHasChanges(cwd: string | null | undefined): boolean {
  const kind = useVcsKind(cwd);
  return kind === "git" || kind === "p4";
}

export function byOrigin(files: ChangedFile[]): { tools: ChangedFile[]; uncertain: ChangedFile[] } {
  return { tools: files.filter((f) => f.origin === "tools"), uncertain: files.filter((f) => f.origin === "uncertain") };
}

/** `stale` : modifié depuis sa lecture. */
export type ReadState = "read" | "stale" | "unread";

/** `choice` : empreinte cochée (null : décoché) dans cette fenêtre depuis la lecture du fichier. */
export function readState(file: Pick<VcsFileDiff, "fingerprint" | "read">, choice?: string | null): ReadState {
  const read = choice === undefined ? file.read : choice;
  if (!file.fingerprint || !read) return "unread";
  return read === file.fingerprint ? "read" : "stale";
}

/** Premier fichier pas encore lu après `path`, dans l'ordre affiché. */
export function nextUnread<F extends { path: string }>(files: F[], path: string, isRead: (f: F) => boolean): F | undefined {
  return files.slice(files.findIndex((f) => f.path === path) + 1).find((f) => !isRead(f));
}

/** Mêmes changements, quel que soit leur affichage (blancs, fichier entier). */
export function sameDiffs(a: Changes | null, b: Changes | null): boolean {
  if (!a || !b) return a === b;
  return a.root === b.root && a.files.length === b.files.length && a.files.every((f, i) => f.path === b.files[i].path && f.diff === b.files[i].diff);
}

/** Lignes de contexte au plus entre l'en-tête d'un bloc et son premier changement. */
const CONTEXT_LINES = 3;

/**
 * Ligne du diff où afficher la raison de chaque bloc : l'en-tête `@@` juste au-dessus, sinon (fichier
 * entier) sa première ligne changée. Un bloc qui n'est pas affiché (blancs ignorés) n'y est pas.
 */
export function placeReasons(rows: DiffRow[], blocks: ChangeBlock[]): Map<DiffRow, ChangeBlock> {
  const placed = new Map<DiffRow, ChangeBlock>();
  const within = (line: number | null, range: [number, number] | null) => line !== null && !!range && line >= range[0] && line <= range[1];
  for (const block of blocks) {
    const first = rows.findIndex((r) => (r.kind === "add" && within(r.new, block.new)) || (r.kind === "del" && within(r.old, block.old)));
    if (first < 0) continue;
    placed.set(noteRow(rows, first), block);
  }
  return placed;
}

/** Où afficher la note du bloc dont la première ligne changée est `rows[first]`. */
function noteRow(rows: DiffRow[], first: number): DiffRow {
  let head = first - 1;
  while (head >= 0 && rows[head].kind === "ctx") head--;
  return rows[head]?.kind === "hunk" && first - head <= CONTEXT_LINES + 1 ? rows[head] : rows[first];
}

/** Bloc affiché : ses lignes changées, qui se suivent (`rows[first]` à `rows[last]`). */
export interface ShownBlock {
  first: number;
  last: number;
  /** Où afficher sa note, comme [`placeReasons`]. */
  note: DiffRow;
}

export function blocksOf(rows: DiffRow[]): ShownBlock[] {
  const blocks: ShownBlock[] = [];
  const changed = (r: DiffRow | undefined) => r?.kind === "add" || r?.kind === "del";
  for (let i = 0; i < rows.length; i++) {
    if (!changed(rows[i])) continue;
    const first = i;
    while (changed(rows[i + 1])) i++;
    blocks.push({ first, last: i, note: noteRow(rows, first) });
  }
  return blocks;
}

const EVT_PASSAGE = "changes-show-passage";
export type Passage = { sessionId: string } & NonNullable<ChangeReason["place"]>;

export async function showPassage(passage: Passage): Promise<void> {
  await emit(EVT_PASSAGE, passage);
  await showMainWindow();
}

export function onShowPassage(f: (passage: Passage) => void): () => void {
  const unlisten = listen<Passage>(EVT_PASSAGE, (e) => f(e.payload));
  return () => void unlisten.then((off) => off());
}

/** Longueur maximale de la demande dans la liste des tours. */
const PROMPT_CHARS = 70;

/** « 14:32 — Corrige le menu (2 fichiers · +12 −3) » ; avec la date si le tour n'est pas d'aujourd'hui. */
export function turnLabel(turn: ChangesTurn, running: boolean, now = new Date()): string {
  const at = new Date(turn.startedAt);
  const today = at.toDateString() === now.toDateString();
  const time = new Intl.DateTimeFormat(locale(), today ? { timeStyle: "short" } : { dateStyle: "short", timeStyle: "short" }).format(at);
  const prompt = turn.prompt ?? t("changes.turn.noPrompt");
  const short = prompt.length > PROMPT_CHARS ? prompt.slice(0, PROMPT_CHARS).trimEnd() + "…" : prompt;
  const { stats } = turn;
  const result = !stats
    ? t("changes.turn.unknown")
    : stats.files === 0
      ? t("changes.turn.none")
      : t("changes.turn.stats", { count: stats.files, added: stats.added, removed: stats.removed });
  return `${time} — ${short} (${running ? `${t("changes.turn.running")}, ` : ""}${result})`;
}

/** Texte de la ligne de fin de tour. */
export function turnLineText({ files, added, removed, uncertain }: ChangesStats): string {
  return t(uncertain === files ? "changes.line.uncertain" : "changes.line", { count: files, added, removed });
}

/** Un tour dont la ligne s'affiche après l'élément `item` d'un bloc de Claude. */
export interface PlacedTurn {
  item: number;
  turn: ChangesTurn;
}

/**
 * Place des lignes de fin de tour, par indice de bloc : après le dernier élément de la réponse du
 * tour. Un bloc peut en avoir plusieurs, quand un tour s'est ouvert sans message de l'utilisateur.
 * Un tour dont la réponse n'est pas affichée (début d'un gros fichier) n'a pas de ligne.
 */
export function placeTurns(blocks: ConversationBlock[], turns: ChangesTurn[]): Map<number, PlacedTurn[]> {
  const placed = new Map<number, PlacedTurn[]>();
  /** Le dernier élément rencontré l'emporte. */
  const last: ({ block: number; item: number } | null)[] = turns.map(() => null);
  let from = 0;
  blocks.forEach((b, block) => {
    if (b.kind !== "claude" || from >= turns.length) return;
    b.items.forEach((it, item) => {
      const lines = itemLines(it);
      while (from < turns.length && turns[from].replyLines![1] < lines[0]) from++;
      for (let i = from; i < turns.length && turns[i].replyLines![0] <= lines[lines.length - 1]; i++) last[i] = { block, item };
    });
  });
  last.forEach((at, i) => {
    if (!at) return;
    const list = placed.get(at.block) ?? [];
    list.push({ item: at.item, turn: turns[i] });
    placed.set(at.block, list);
  });
  return placed;
}

/** Tours à signaler : ceux qui ont changé des fichiers, sans le tour en cours (`busy`). */
export function changedTurns(turns: ChangesTurn[], busy: boolean): ChangesTurn[] {
  return turns.filter((x) => x.stats && x.stats.files > 0 && x.replyLines && !(busy && x.endedAt === null));
}

/** Relectures après une fin de tour : elle est annoncée avant la photo de fin (8 s au plus) et
 *  parfois avant les dernières lignes du `.jsonl`. */
const RELOAD_DELAYS_MS = [1500, 3000, 6000];

const NO_TURNS: ChangesTurn[] = [];

/**
 * Tours à signaler dans la conversation, lus à son premier affichage (`shown`) puis à chaque fin de
 * tour, sans rien retarder. Un tour inchangé garde le même objet. Vide hors de git.
 */
export function useChangedTurns(sessionId: string | null, cwd: string | null, shown: boolean): ChangesTurn[] {
  const git = useVcsKind(cwd) === "git";
  const [seen, setSeen] = useState(shown);
  if (shown && !seen) setSeen(true);
  const [turns, setTurns] = useState(NO_TURNS);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!sessionId || !git || !seen) return;
    let gen = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = (delays: number[]) => {
      const mine = ++gen;
      clearTimeout(timer);
      const read = async (left: number[]) => {
        const list = await api.changesTurns(sessionId).catch(() => null);
        if (mine !== gen) return;
        if (list) setTurns((old) => keepSame(old, list));
        const [delay, ...rest] = left;
        const ended = list?.[list.length - 1]?.endedAt != null;
        // Une relecture au moins, puis jusqu'à la photo de fin.
        if (delay !== undefined && (left === delays || !ended)) timer = setTimeout(() => void read(rest), delay);
      };
      void read(delays);
    };
    let wasBusy = isAgentBusy(getActivity(sessionId));
    setBusy(wasBusy);
    load([]);
    const off = subscribeActivity(sessionId, (a) => {
      const now = isAgentBusy(a);
      if (now === wasBusy) return;
      wasBusy = now;
      setBusy(now);
      if (!now) load(RELOAD_DELAYS_MS);
    });
    return () => {
      gen++;
      clearTimeout(timer);
      off();
    };
  }, [sessionId, git, seen]);

  return useMemo(() => (git ? changedTurns(turns, busy) : NO_TURNS), [git, turns, busy]);
}

/** `next`, avec les objets de `old` pour les tours inchangés : leurs blocs ne sont pas redessinés. */
function keepSame(old: ChangesTurn[], next: ChangesTurn[]): ChangesTurn[] {
  const before = new Map(old.map((x) => [x.id, x]));
  return next.map((x) => {
    const known = before.get(x.id);
    return known && JSON.stringify(known) === JSON.stringify(x) ? known : x;
  });
}

// Résultat du scan (projets et conversations), hors d'`App.tsx` : relu au démarrage, à chaque
// `sessions-changed` et après les actions qui déplacent des fichiers. Chaque nouveau résultat
// garde les objets inchangés du précédent (projets, conversations, worktrees) : un composant
// mémorisé (`memo`) qui reçoit un projet ou une conversation intacte ne se redessine pas, et un
// scan identique ne redessine rien du tout.
//
// - rescan()            relance le scan ; une réponse dépassée n'est pas appliquée (ni la config
//                        qu'il a modifiée, voir `ScanResult.config`)
// - invalidateScans()   écarte les scans en cours (la config vient de changer ce qu'ils lisent)
// - getScan()           résultat courant (null avant le premier scan)
// - useScan()           résultat courant (composants React)
// - mergeScan(prev, next)  partage des objets inchangés (pur, testé)

import { useSyncExternalStore } from "react";
import { api, localizeScan, type ProjectInfo, type ScanResult, type SessionInfo, type WorktreeInfo } from "./api";
import { setConfig } from "./configStore";
import { onLanguageChange } from "./i18n";

let current: ScanResult | null = null;
const listeners = new Set<() => void>();
/** Numéro du dernier scan demandé, et du dernier appliqué ou écarté. */
let requested = 0;
let settled = 0;

/** Remplace le résultat du scan ; rien n'est notifié s'il n'a pas changé. */
function setScan(next: ScanResult) {
  const merged = mergeScan(current, next);
  if (merged === current) return;
  current = merged;
  listeners.forEach((f) => f());
}

// Les titres de repli sont traduits à la lecture du scan : à retraduire quand la langue change.
onLanguageChange(() => {
  if (current) setScan(localizeScan(current));
});

/**
 * Relance le scan et applique sa réponse, sauf si un scan demandé après lui a déjà été
 * appliqué ou si `invalidateScans` l'a écarté. Renvoie la réponse dans tous les cas.
 */
export async function rescan(): Promise<ScanResult> {
  const gen = ++requested;
  const result = await api.scan();
  if (gen > settled) {
    settled = gen;
    if (result.config) setConfig(result.config);
    setScan(result);
  }
  return result;
}

/**
 * Écarte les scans en cours : leur réponse, lue avant un changement de la config (projet
 * archivé…), le contredirait. Le prochain `rescan` repart de l'état à jour.
 */
export function invalidateScans() {
  settled = requested;
}

export function getScan(): ScanResult | null {
  return current;
}

function subscribe(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

/** Clé de l'entrée fixe « Hors projet ». */
export const isNoProjectKey = (key: string) => current?.projects.find((p) => p.noProject)?.key === key;

/** Résultat du scan courant (null avant le premier). */
export function useScan(): ScanResult | null {
  return useSyncExternalStore(subscribe, getScan);
}

const sameWorktree = (a: WorktreeInfo | null | undefined, b: WorktreeInfo | null | undefined) =>
  a === b || (!!a && !!b && a.name === b.name && a.path === b.path && a.exists === b.exists) || (!a && !b);

/**
 * Même conversation : le fichier n'a pas changé (`modifiedMs`, `fileSize`) et rien de ce qui
 * est calculé à côté non plus (titre personnalisé, worktree…).
 */
function sameSession(a: SessionInfo, b: SessionInfo): boolean {
  return (
    a.modifiedMs === b.modifiedMs &&
    a.fileSize === b.fileSize &&
    a.id === b.id &&
    a.projectKey === b.projectKey &&
    a.cwd === b.cwd &&
    a.title === b.title &&
    a.titleSource === b.titleSource &&
    a.firstPrompt === b.firstPrompt &&
    a.createdAt === b.createdAt &&
    a.updatedAt === b.updatedAt &&
    a.messageCount === b.messageCount &&
    a.skippedLines === b.skippedLines &&
    a.provisional === b.provisional &&
    sameWorktree(a.worktree, b.worktree)
  );
}

/** Garde les éléments inchangés de `prev` ; renvoie `prev` lui-même si rien n'a changé. */
function mergeList<T>(prev: readonly T[] | undefined, next: T[], keyOf: (x: T) => string, merge: (a: T, b: T) => T): T[] {
  const old = new Map((prev ?? []).map((x) => [keyOf(x), x]));
  let changed = !prev || prev.length !== next.length;
  const out = next.map((x, i) => {
    const before = old.get(keyOf(x));
    const kept = before ? merge(before, x) : x;
    if (!changed && prev![i] !== kept) changed = true;
    return kept;
  });
  return changed ? out : (prev as T[]);
}

function mergeProject(a: ProjectInfo, b: ProjectInfo): ProjectInfo {
  const sessions = mergeList(a.sessions, b.sessions, (s) => s.id, (x, y) => (sameSession(x, y) ? x : y));
  const same =
    sessions === a.sessions && a.key === b.key && a.path === b.path && a.exists === b.exists && a.isTemp === b.isTemp && a.lastActivity === b.lastActivity;
  return same ? a : { ...b, sessions };
}

/** Nouveau résultat du scan, avec les objets inchangés de `prev` ; `prev` si tout est identique. */
export function mergeScan(prev: ScanResult | null, next: ScanResult): ScanResult {
  if (!prev) return next;
  const projects = mergeList(prev.projects, next.projects, (p) => p.key, mergeProject);
  const same = projects === prev.projects && prev.terminal === next.terminal && prev.claudeRoot === next.claudeRoot && prev.appDir === next.appDir;
  return same ? prev : { ...next, projects };
}

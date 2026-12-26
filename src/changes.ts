// Changements d'une conversation (voir GLOSSARY.md et src-tauri/src/changes.rs) : ouverture de
// leur fenêtre (src/components/ChangesWindow.tsx) et textes de ses listes.
//
// - useVcsKind(dossier)          gestionnaire de versions du dossier
// - useHasChanges(dossier)       la conversation de ce dossier peut avoir des Changements (git, p4)
// - openChangesWindow(…)         une fenêtre par conversation, `?changes=<id>`
// - changesWindowTarget()        conversation affichée, si la page est une fenêtre de Changements
// - byOrigin(fichiers)           sépare les fichiers d'origine incertaine
// - turnLabel(tour)              un tour dans la liste « Étendue »

import { useEffect, useState } from "react";
import { api, type ChangedFile, type ChangesTurn, type VcsKind } from "./api";
import { openAppWindow } from "./appWindow";
import { locale, t } from "./i18n";

export interface ChangesTarget {
  sessionId: string;
  /** Dossier de la conversation. */
  cwd: string;
  title: string;
}

export function openChangesWindow({ sessionId, cwd, title }: ChangesTarget): Promise<void> {
  return openAppWindow(`changes-${sessionId}`, { changes: sessionId, cwd, title }, t("changes.windowTitle", { title }));
}

export function changesWindowTarget(): ChangesTarget | null {
  const params = new URLSearchParams(window.location.search);
  const sessionId = params.get("changes");
  return sessionId ? { sessionId, cwd: params.get("cwd") ?? "", title: params.get("title") ?? "" } : null;
}

/** Dernière réponse connue par dossier, affichée en attendant la nouvelle. */
const known = new Map<string, VcsKind>();

/** `undefined` : pas encore connu. */
export function useVcsKind(cwd: string | null | undefined): VcsKind | undefined {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!cwd) return;
    let live = true;
    api
      .vcsDetect(cwd)
      .then((r) => r.kind, (): VcsKind => "none")
      .then((kind) => {
        // Redessiné même si la réponse est déjà connue : un autre composant, démonté depuis, a pu la
        // recevoir après l'affichage de celui-ci.
        known.set(cwd, kind);
        if (live) redraw((n) => n + 1);
      });
    return () => {
      live = false;
    };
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

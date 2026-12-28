// Diff d'un fichier avec ses fils de commentaire sur place, commun à la fenêtre d'une review
// (ReviewWindow.tsx) et à celle des Changements (src/components/ChangesWindow.tsx).

import { useMemo, type ReactNode } from "react";
import { Plus } from "lucide-react";
import type { ReviewThread, VcsFileDiff } from "../../api";
import { parseUnified, type DiffRow } from "../../diff";
import { t } from "../../i18n";
import { FileDiff } from "../../components/DiffView";
import { lineMarks } from "./threadMarks";
import { CommentComposer, ThreadView, type ThreadHost } from "./ThreadView";

/** Commentaire en cours de rédaction : fichier et plage (null : le fichier entier). */
export interface Draft {
  file: string;
  lines: [number, number] | null;
  /** Texte tapé, gardé quand le formulaire change de place. */
  body: { text: string };
}

export const newDraft = (file: string, lines: Draft["lines"]): Draft => ({ file, lines, body: { text: "" } });

export interface CommentCtx {
  host: ThreadHost;
  draft: Draft | null;
  onGutter: (file: string, line: number, extend: boolean) => void;
  onDraft: (d: Draft | null) => void;
  onSubmit: (text: string) => void;
}

/** `src/a.ts:3-9`, `src/a.ts:3` ou `src/a.ts`. */
export function location(file: string, lines: [number, number] | null): string {
  if (!lines) return file;
  return lines[0] === lines[1] ? `${file}:${lines[0]}` : `${file}:${lines[0]}-${lines[1]}`;
}

const ownRange = (th: ReviewThread) => (th.status === "obsolete" ? null : th.lines);

interface Props {
  file: VcsFileDiff;
  threads: ReviewThread[];
  mode: "unified" | "split";
  /** Texte affiché pour un binaire. */
  binaryHelp: string;
  ctx: CommentCtx;
  /** Lignes d'un fil dans le diff affiché, null s'il n'y est pas. Par défaut, les siennes. */
  rangeOf?: (th: ReviewThread, rows: DiffRow[]) => [number, number] | null;
  /** Notes des blocs du diff. */
  notesOf?: (rows: DiffRow[]) => ReadonlyMap<DiffRow, ReactNode>;
}

export function CommentedFile({ file, threads, mode, binaryHelp, ctx, rangeOf = ownRange, notesOf }: Props) {
  const { host } = ctx;
  const shownDiff = file.view ?? file.diff;
  const rows = useMemo(() => parseUnified(shownDiff), [shownDiff]);
  const draft = ctx.draft?.file === file.path ? ctx.draft : null;
  const shown = useMemo(() => new Set(rows.flatMap((r) => r.new ?? [])), [rows]);
  // Le diff a pu être relu pendant la rédaction : sans sa ligne, le formulaire passe en tête.
  const draftEnd = draft?.lines && shown.has(draft.lines[1]) ? draft.lines[1] : null;

  // Fils par dernière ligne commentée ; les autres (fichier entier, lignes hors du diff,
  // obsolètes) vont en tête ou en fin de fichier.
  const byEnd = new Map<number, ReviewThread[]>();
  const top: ReviewThread[] = [];
  const bottom: ReviewThread[] = [];
  const ranges = new Map(threads.map((th) => [th.id, rangeOf(th, rows)]));
  for (const th of threads) {
    const end = ranges.get(th.id)?.[1];
    if (!th.lines) top.push(th);
    else if (end === undefined || !shown.has(end)) bottom.push(th);
    else byEnd.set(end, [...(byEnd.get(end) ?? []), th]);
  }
  const marks = lineMarks(threads, [...shown], (th) => ranges.get(th.id) ?? null);

  const view = (th: ReviewThread) => <ThreadView key={th.id} host={host} thread={th} />;
  const composer = draft && (
    <CommentComposer
      location={location(draft.file, draft.lines)}
      placeholder={host.labels.commentPlaceholder}
      body={draft.body}
      onSubmit={ctx.onSubmit}
      onCancel={() => ctx.onDraft(null)}
    />
  );
  const after = (line: number | null) => {
    if (line === null) return null;
    const list = byEnd.get(line) ?? [];
    if (!list.length && draftEnd !== line) return null;
    return (
      <div className="review-threads">
        {list.map(view)}
        {draftEnd === line && composer}
      </div>
    );
  };
  const selected = (line: number | null) => line !== null && !!draft?.lines && line >= draft.lines[0] && line <= draft.lines[1];
  const mark = (line: number | null) => (line === null ? undefined : marks.get(line));
  const gutter = (line: number | null) =>
    line !== null && !host.locked ? (
      <button className="review-gutter-btn" onClick={(e) => ctx.onGutter(file.path, line, e.shiftKey)} title={t("review.window.commentLine")}>
        <Plus size={11} />
      </button>
    ) : null;

  return (
    <>
      {(top.length > 0 || (draft && draftEnd === null)) && (
        <div className="review-threads">
          {top.map(view)}
          {draftEnd === null && composer}
        </div>
      )}
      <FileDiff file={file} rows={rows} mode={mode} binaryHelp={binaryHelp} slots={{ after, selected, mark, gutter, notes: notesOf?.(rows) }} />
      {bottom.length > 0 && (
        <div className="review-threads">
          <div className="review-threads-title">{t("review.window.detachedThreads")}</div>
          {bottom.map(view)}
        </div>
      )}
    </>
  );
}

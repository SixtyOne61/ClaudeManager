// Fenêtre de diff d'une review (spec, « Fenêtre de diff » et « Fils de commentaire ») : liste
// des fichiers de la changelist cible, diff de chacun (unifié ou côte à côte) avec ses fils de
// commentaire sur place, fichiers hors changelist (p4), message de commit ou description de
// changelist proposé par l'auteur puis modifiable.
//
// Commenter : « + » dans la marge d'une ligne (Maj+clic sur une autre ligne du même fichier
// pour une plage), ou « Commenter le fichier ». Le commentaire part tout de suite chez
// l'auteur, par sa file d'attente ; sa réponse s'affiche dans le fil.
// Le diff se rafraîchit (et les fils se ré-ancrent) à chaque fin de tour de l'auteur, sans
// perdre la position de lecture.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { ExternalLink, FileDiff as FileDiffIcon, FilePlus, FileMinus, FileX, Loader2, MessageSquarePlus, Plus, RefreshCw, Columns2, Rows3, Repeat, Eraser, FileText, Scissors } from "lucide-react";
import {
  api,
  errorMessage,
  type Review,
  type ReviewThread,
  type VcsChangelist,
  type VcsFileDiff,
  type VcsLooseFile,
  type VcsStatus,
} from "../../api";
import { subscribeActivity } from "../../activity";
import { applyLanguage } from "../../i18n/translate";
import { t } from "../../i18n";
import { parseUnified, toSplit, type DiffRow } from "./diff";
import { EVT_REVIEW_RESUME, reviewOfAuthor, useReviews } from "./loop";
import { ReviewCostLabel } from "./ReviewCost";
import { enqueueAuthor, useAuthorQueue } from "./turns";
import { CommentComposer, ThreadView, sendThreadToAuthor } from "./ThreadView";
import { ApproveBar } from "./ApproveBar";

type Mode = "unified" | "split";
const MODE_PREF = "claudeManager.reviewDiffMode";

function loadMode(): Mode {
  try {
    return localStorage.getItem(MODE_PREF) === "split" ? "split" : "unified";
  } catch {
    return "unified";
  }
}

const WS_PREF = "claudeManager.reviewIgnoreWhitespace";

/** Blancs ignorés par défaut. */
function loadIgnoreWs(): boolean {
  try {
    return localStorage.getItem(WS_PREF) !== "0";
  } catch {
    return true;
  }
}

export function ReviewWindow({ authorId }: { authorId: string }) {
  // Langue de l'interface, comme la fenêtre principale.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    api
      .getConfig()
      .then((c) => applyLanguage(c.language))
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);
  const reviews = useReviews();
  const review = reviewOfAuthor(reviews, authorId);
  useEffect(() => {
    document.title = t("review.window.title");
  }, [ready]);
  if (!ready) return null;
  if (!review) return <div className="review-window review-empty">{t("review.window.loading")}</div>;
  return <ReviewScreen review={review} />;
}

/** Commentaire en cours de rédaction : fichier et plage (null : le fichier entier). */
interface Draft {
  file: string;
  lines: [number, number] | null;
}

function ReviewScreen({ review }: { review: Review }) {
  const { authorId, cwd } = review;
  const [files, setFiles] = useState<VcsFileDiff[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<Mode>(loadMode);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ignoreWs, setIgnoreWs] = useState(loadIgnoreWs);
  // Fichiers montrés en entier (le choix se perd à la fermeture de la fenêtre).
  const [fullFiles, setFullFiles] = useState<readonly string[]>([]);
  const isP4 = review.change !== null;
  const locked = review.phase !== "diff";

  // Seule la dernière lecture demandée s'applique (réglages changés, tour de l'auteur fini…).
  const reloadGen = useRef(0);
  const reload = useCallback(() => {
    const gen = ++reloadGen.current;
    const latest = () => gen === reloadGen.current;
    setLoading(true);
    api
      .vcsFiles(cwd, review.change, ignoreWs, fullFiles as string[], review.queue ?? false)
      .then((f) => {
        if (!latest()) return;
        setFiles(f);
        setError(null);
        // Le code a pu bouger : les fils suivent leurs lignes.
        return api.reviewReanchor(authorId, f.map((x) => x.path));
      })
      .catch((e) => latest() && setError(errorMessage(e)))
      .finally(() => latest() && setLoading(false));
  }, [cwd, review.change, review.queue, authorId, ignoreWs, fullFiles]);
  useEffect(reload, [reload]);
  useEffect(() => () => void ++reloadGen.current, []);
  const reloadRef = useRef(reload);
  reloadRef.current = reload;

  const toggleIgnoreWs = () => {
    const next = !ignoreWs;
    setIgnoreWs(next);
    try {
      localStorage.setItem(WS_PREF, next ? "1" : "0");
    } catch {
      /* préférence non mémorisée */
    }
  };
  const toggleFull = (path: string) =>
    setFullFiles((l) => (l.includes(path) ? l.filter((p) => p !== path) : [...l, path]));

  // « Ouvrir le diff » (outil externe) : fichiers en cours d'ouverture (~5 s au plus).
  const [opening, setOpening] = useState<ReadonlySet<string>>(new Set());
  const openDiff = (path: string) => {
    setOpening((s) => new Set(s).add(path));
    api
      .vcsOpenExternalDiff(cwd, authorId, path)
      .catch((e) => setError(errorMessage(e)))
      .finally(() =>
        setOpening((s) => {
          const next = new Set(s);
          next.delete(path);
          return next;
        }),
      );
  };

  // Fichiers modifiés après l'approbation du reviewer (jamais relus par lui) : signalés.
  const [changedAfter, setChangedAfter] = useState<ReadonlySet<string>>(new Set());
  const approvedSnapshot = review.approvedSnapshot ?? null;
  useEffect(() => {
    if (!files || approvedSnapshot === null) {
      setChangedAfter(new Set());
      return;
    }
    let live = true;
    api
      .reviewChangedSinceApproval(
        authorId,
        files.map((f) => ({ path: f.path, diff: f.diff ?? null })),
      )
      .then((paths) => live && setChangedAfter(new Set(paths)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [files, approvedSnapshot, authorId]);

  // Fin de chaque tour de l'auteur : le diff se rafraîchit.
  useEffect(() => {
    let wasRunning = false;
    return subscribeActivity(authorId, (a) => {
      if (a?.state === "running") wasRunning = true;
      else if (wasRunning) {
        wasRunning = false;
        reloadRef.current();
      }
    });
  }, [authorId]);

  const chooseMode = (m: Mode) => {
    setMode(m);
    try {
      localStorage.setItem(MODE_PREF, m);
    } catch {
      /* préférence non mémorisée */
    }
  };

  const fileRefs = useRef(new Map<string, HTMLElement>());
  const scrollTo = (path: string) => fileRefs.current.get(path)?.scrollIntoView({ block: "start", behavior: "smooth" });

  /** « + » dans la marge : nouvelle ligne, ou (Maj) extension de la plage en cours. */
  const onGutter = (file: string, line: number, extend: boolean) => {
    setDraft((d) => {
      if (extend && d?.file === file && d.lines) return { file, lines: [Math.min(d.lines[0], line), Math.max(d.lines[1], line)] };
      return { file, lines: [line, line] };
    });
  };

  const submit = async (text: string) => {
    if (!draft) return;
    try {
      const { review: r, threadId } = await api.reviewAddComment(authorId, draft.file, draft.lines, text);
      setDraft(null);
      void sendThreadToAuthor(r, threadId);
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const threadsByFile = useMemo(() => {
    const m = new Map<string, ReviewThread[]>();
    for (const th of review.threads) m.set(th.file, [...(m.get(th.file) ?? []), th]);
    return m;
  }, [review.threads]);
  const orphanThreads = review.threads.filter((th) => !files?.some((f) => f.path === th.file));
  const unresolved = review.threads.filter((th) => th.status === "open").length;

  const ctx: FileCtx = { review, draft, locked, onGutter, onDraft: setDraft, onSubmit: submit, onError: setError, opening, onOpenDiff: openDiff };

  return (
    <div className="review-window">
      <header className="review-header">
        <FileDiffIcon size={16} />
        <strong className="review-header-title">{t("review.window.heading", { folder: folderName(cwd) })}</strong>
        {isP4 && <ChangelistPicker review={review} />}
        <span className="review-tag">{t("review.window.openThreads", { count: unresolved })}</span>
        <ReviewCostLabel review={review} />
        <span className="review-header-spacer" />
        {review.phase === "loop" && (
          <span className="review-thread-state">
            <Loader2 size={12} className="spin" /> {t("review.window.loopRunning")}
          </span>
        )}
        {review.phase === "diff" && (
          <button className="btn small" onClick={() => void emit(EVT_REVIEW_RESUME, authorId)} title={t("review.window.resumeTitle")}>
            <Repeat size={13} /> {t("review.window.resume")}
          </button>
        )}
        <button
          className={"btn small" + (ignoreWs ? " active" : "")}
          onClick={toggleIgnoreWs}
          aria-pressed={ignoreWs}
          title={t("review.window.ignoreWsTitle")}
        >
          <Eraser size={13} /> {t("review.window.ignoreWs")}
        </button>
        <div className="review-mode" role="group" aria-label={t("review.window.modeLabel")}>
          <button className={"btn small" + (mode === "unified" ? " active" : "")} onClick={() => chooseMode("unified")}>
            <Rows3 size={13} /> {t("review.window.unified")}
          </button>
          <button className={"btn small" + (mode === "split" ? " active" : "")} onClick={() => chooseMode("split")}>
            <Columns2 size={13} /> {t("review.window.split")}
          </button>
        </div>
        <button className="btn small" onClick={reload} disabled={loading} title={t("review.window.refresh")}>
          {loading ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} {t("review.window.refresh")}
        </button>
      </header>
      <div className="review-body">
        <aside className="review-files">
          <div className="review-files-title">{t("review.window.files", { count: files?.length ?? 0 })}</div>
          {files?.map((f) => {
            const open = (threadsByFile.get(f.path) ?? []).filter((th) => th.status === "open").length;
            return (
              <div key={f.path} className="review-file-row">
                <button className="review-file-item" onClick={() => scrollTo(f.path)} title={f.path}>
                  <StatusIcon status={f.status} />
                  <span className="review-file-name">{f.path}</span>
                  {changedAfter.has(f.path) && (
                    <span className="review-tag changed-after" title={t("review.window.changedAfterApprovalTitle")}>
                      {t("review.window.changedAfterApproval")}
                    </span>
                  )}
                  {f.binary && <span className="review-tag">{t("review.window.binary")}</span>}
                  {ignoreWs && f.wsOnly && <span className="review-tag">{t("review.window.wsOnly")}</span>}
                  {open > 0 && <span className="review-tag count">{open}</span>}
                </button>
                {f.externalDiff && <OpenDiffButton path={f.path} ctx={ctx} />}
              </div>
            );
          })}
          {isP4 && <LooseFiles review={review} onAdded={reload} />}
        </aside>
        <main className="review-diff">
          {error && (
            <div className="banner warn review-error" onClick={() => setError(null)}>
              {error}
            </div>
          )}
          {changedAfter.size > 0 && (
            <div className="banner review-changed-after-banner" role="status">
              {t("review.window.changedAfterApprovalCount", { count: changedAfter.size })}
            </div>
          )}
          {orphanThreads.length > 0 && files && (
            <section className="review-file">
              <div className="review-file-header">{t("review.window.otherThreads")}</div>
              <div className="review-threads">
                {orphanThreads.map((th) => (
                  <ThreadView key={th.id} review={review} thread={th} onError={setError} />
                ))}
              </div>
            </section>
          )}
          {files && files.length === 0 && !error && <div className="review-empty">{t("review.window.noFiles")}</div>}
          {files?.map((f) => (
            <section
              key={f.path}
              className="review-file"
              ref={(el) => {
                if (el) fileRefs.current.set(f.path, el);
                else fileRefs.current.delete(f.path);
              }}
            >
              <div className="review-file-header">
                <StatusIcon status={f.status} />
                <span className="review-file-path">{f.path}</span>
                <span className="review-tag">{t(STATUS_KEY[f.status])}</span>
                {ignoreWs && f.wsOnly && <span className="review-tag" title={t("review.window.wsOnlyTitle")}>{t("review.window.wsOnly")}</span>}
                {f.externalDiff && <OpenDiffButton path={f.path} ctx={ctx} />}
                {!f.binary && f.status === "modified" && (
                  <button className="link-btn" onClick={() => toggleFull(f.path)} disabled={loading}>
                    {fullFiles.includes(f.path) ? <><Scissors size={12} /> {t("review.window.showHunks")}</> : <><FileText size={12} /> {t("review.window.showFull")}</>}
                  </button>
                )}
                {!locked && (
                  <button className="link-btn" onClick={() => setDraft({ file: f.path, lines: null })}>
                    <MessageSquarePlus size={12} /> {t("review.window.commentFile")}
                  </button>
                )}
              </div>
              <FileBody file={f} threads={threadsByFile.get(f.path) ?? []} mode={mode} ctx={ctx} />
            </section>
          ))}
        </main>
      </div>
      <footer className="review-footer">
        {/* Review de la file du Chantier : la file commit elle-même, rien n'est poussé ni soumis. */}
        {review.queue ? <p className="review-queue-note">{t(isP4 ? "review.window.queueNoteP4" : "review.window.queueNote")}</p> : <CommitMessage review={review} />}
      </footer>
    </div>
  );
}

const STATUS_KEY = { modified: "review.window.modified", added: "review.window.added", deleted: "review.window.deleted" } as const;

function StatusIcon({ status }: { status: VcsStatus }) {
  if (status === "added") return <FilePlus size={13} className="review-status added" />;
  if (status === "deleted") return <FileMinus size={13} className="review-status deleted" />;
  return <FileDiffIcon size={13} className="review-status modified" />;
}

function folderName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

// ---- Diff d'un fichier, avec ses fils -----------------------------------------------------

interface FileCtx {
  review: Review;
  draft: Draft | null;
  locked: boolean;
  onGutter: (file: string, line: number, extend: boolean) => void;
  onDraft: (d: Draft | null) => void;
  onSubmit: (text: string) => void;
  onError: (m: string) => void;
  /** Fichiers dont l'outil de diff externe est en cours d'ouverture. */
  opening: ReadonlySet<string>;
  onOpenDiff: (path: string) => void;
}

/** « Ouvrir le diff » d'un fichier avec l'outil de diff externe du projet. */
function OpenDiffButton({ path, ctx }: { path: string; ctx: FileCtx }) {
  const busy = ctx.opening.has(path);
  return (
    <button className="link-btn review-open-diff" onClick={() => ctx.onOpenDiff(path)} disabled={busy} title={t("review.window.openDiffTitle")}>
      {busy ? <Loader2 size={12} className="spin" /> : <ExternalLink size={12} />} {t(busy ? "review.window.openingDiff" : "review.window.openDiff")}
    </button>
  );
}

function location(d: Draft): string {
  if (!d.lines) return d.file;
  return d.lines[0] === d.lines[1] ? `${d.file}:${d.lines[0]}` : `${d.file}:${d.lines[0]}-${d.lines[1]}`;
}

function FileBody({ file, threads, mode, ctx }: { file: VcsFileDiff; threads: ReviewThread[]; mode: Mode; ctx: FileCtx }) {
  const shownDiff = file.view ?? file.diff;
  const rows = useMemo(() => parseUnified(shownDiff), [shownDiff]);
  const draft = ctx.draft?.file === file.path ? ctx.draft : null;
  const shown = useMemo(() => new Set(rows.flatMap((r) => (r.new !== null ? [r.new] : []))), [rows]);

  // Fils par dernière ligne commentée ; les autres (fichier entier, lignes hors du diff,
  // obsolètes) vont en tête ou en fin de fichier.
  const byEnd = new Map<number, ReviewThread[]>();
  const top: ReviewThread[] = [];
  const bottom: ReviewThread[] = [];
  for (const th of threads) {
    if (!th.lines) top.push(th);
    else if (th.status === "obsolete" || !shown.has(th.lines[1])) bottom.push(th);
    else byEnd.set(th.lines[1], [...(byEnd.get(th.lines[1]) ?? []), th]);
  }

  const after = (line: number | null) => {
    if (line === null) return null;
    const list = byEnd.get(line) ?? [];
    const composer = draft?.lines && draft.lines[1] === line;
    if (!list.length && !composer) return null;
    return (
      <div className="review-threads">
        {list.map((th) => (
          <ThreadView key={th.id} review={ctx.review} thread={th} onError={ctx.onError} />
        ))}
        {composer && <CommentComposer location={location(draft)} onSubmit={ctx.onSubmit} onCancel={() => ctx.onDraft(null)} />}
      </div>
    );
  };
  const selected = (line: number | null) => line !== null && !!draft?.lines && line >= draft.lines[0] && line <= draft.lines[1];
  const gutter = (line: number | null) =>
    line !== null && !ctx.locked ? (
      <button className="review-gutter-btn" onClick={(e) => ctx.onGutter(file.path, line, e.shiftKey)} title={t("review.window.commentLine")}>
        <Plus size={11} />
      </button>
    ) : null;

  return (
    <>
      {(top.length > 0 || (draft && !draft.lines)) && (
        <div className="review-threads">
          {top.map((th) => (
            <ThreadView key={th.id} review={ctx.review} thread={th} onError={ctx.onError} />
          ))}
          {draft && !draft.lines && <CommentComposer location={location(draft)} onSubmit={ctx.onSubmit} onCancel={() => ctx.onDraft(null)} />}
        </div>
      )}
      {file.binary ? (
        <div className="review-binary">{t(file.externalDiff ? "review.window.binaryExternalHelp" : "review.window.binaryHelp")}</div>
      ) : rows.length === 0 ? (
        <div className="review-binary">{t(file.wsOnly ? "review.window.wsOnlyHelp" : "review.window.noChange")}</div>
      ) : mode === "split" ? (
        <SplitDiff rows={rows} after={after} selected={selected} gutter={gutter} />
      ) : (
        <UnifiedDiff rows={rows} after={after} selected={selected} gutter={gutter} />
      )}
      {bottom.length > 0 && (
        <div className="review-threads">
          <div className="review-threads-title">{t("review.window.detachedThreads")}</div>
          {bottom.map((th) => (
            <ThreadView key={th.id} review={ctx.review} thread={th} onError={ctx.onError} />
          ))}
        </div>
      )}
    </>
  );
}

interface TableProps {
  rows: DiffRow[];
  /** Fils (et formulaire) à placer après la ligne `line` du nouveau fichier. */
  after: (line: number | null) => React.ReactNode;
  selected: (line: number | null) => boolean;
  gutter: (line: number | null) => React.ReactNode;
}

/** Texte d'une ligne, avec les mots modifiés surlignés quand la ligne a un vis-à-vis. */
function RowText({ row }: { row: DiffRow }) {
  if (!row.segs) return <>{row.text}</>;
  return (
    <>
      {row.segs.map((s, i) => (s.changed ? <mark key={i} className="review-word">{s.text}</mark> : s.text))}
    </>
  );
}

function UnifiedDiff({ rows, after, selected, gutter }: TableProps) {
  return (
    <table className="review-table unified">
      <colgroup>
        <col className="review-col-ln" />
        <col className="review-col-ln" />
        <col />
      </colgroup>
      <tbody>
        {rows.map((r, i) => {
          if (r.kind === "hunk")
            return (
              <tr key={i} className="review-hunk">
                <td colSpan={3}>{r.text}</td>
              </tr>
            );
          const extra = after(r.new);
          return (
            <Fragment key={i}>
              <tr className={"review-row " + r.kind + (selected(r.new) ? " selected" : "")}>
                <td className="review-ln">{r.old ?? ""}</td>
                <td className="review-ln review-ln-new">
                  {gutter(r.new)}
                  {r.new ?? ""}
                </td>
                <td className="review-code">
                  <span className="review-op">{r.kind === "add" ? "+" : r.kind === "del" ? "-" : " "}</span>
                  <RowText row={r} />
                </td>
              </tr>
              {extra && (
                <tr className="review-thread-row">
                  <td colSpan={3}>{extra}</td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

function SplitDiff({ rows, after, selected, gutter }: TableProps) {
  const split = useMemo(() => toSplit(rows), [rows]);
  return (
    <table className="review-table split">
      <colgroup>
        <col className="review-col-ln" />
        <col />
        <col className="review-col-ln" />
        <col />
      </colgroup>
      <tbody>
        {split.map((s, i) => {
          if (s.hunk)
            return (
              <tr key={i} className="review-hunk">
                <td colSpan={4}>{s.hunk.text}</td>
              </tr>
            );
          const right = s.right?.new ?? null;
          const extra = after(right);
          return (
            <Fragment key={i}>
              <tr className={"review-row" + (selected(right) ? " selected" : "")}>
                <td className={"review-ln" + (s.left ? "" : " empty")}>{s.left?.old ?? ""}</td>
                <td className={"review-code" + (s.left ? " " + s.left.kind : " empty")}>{s.left && <RowText row={s.left} />}</td>
                <td className={"review-ln review-ln-new" + (s.right ? "" : " empty")}>
                  {gutter(right)}
                  {right ?? ""}
                </td>
                <td className={"review-code" + (s.right ? " " + s.right.kind : " empty")}>{s.right && <RowText row={s.right} />}</td>
              </tr>
              {extra && (
                <tr className="review-thread-row">
                  <td colSpan={4}>{extra}</td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

// ---- Changelist cible (p4) ----------------------------------------------------------------

function ChangelistPicker({ review }: { review: Review }) {
  const [lists, setLists] = useState<VcsChangelist[]>([]);
  useEffect(() => {
    api.vcsPendingChangelists(review.cwd).then(setLists, () => {});
  }, [review.cwd]);
  const current = review.change ?? "default";
  const options = lists.some((l) => l.change === current) ? lists : [{ change: current, description: "" }, ...lists];
  return (
    <select
      className="select review-cl"
      value={current}
      onChange={(e) => api.reviewSetChange(review.authorId, e.target.value).catch(() => {})}
      aria-label={t("review.window.changelist")}
    >
      {options.map((l) => (
        <option key={l.change} value={l.change}>
          {l.change === "default" ? t("review.window.defaultChangelist") : `${l.change} — ${l.description.split("\n")[0].slice(0, 60)}`}
        </option>
      ))}
    </select>
  );
}

/** Fichiers modifiés mais ouverts dans aucune changelist (p4 `reconcile -n`, parfois lent). */
function LooseFiles({ review, onAdded }: { review: Review; onAdded: () => void }) {
  const [loose, setLoose] = useState<VcsLooseFile[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setLoose(null);
    api.vcsOutOfChangelist(review.cwd).then(setLoose, (e) => setError(errorMessage(e)));
  }, [review.cwd]);
  useEffect(load, [load]);
  const add = async (files: VcsLooseFile[]) => {
    setBusy(true);
    try {
      await api.vcsAddToChangelist(review.cwd, review.change ?? "default", files.map((f) => f.localPath));
      onAdded();
      load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="review-loose">
      <div className="review-files-title">
        {t("review.window.loose")}
        {loose && loose.length > 1 && (
          <button className="link-btn" disabled={busy} onClick={() => add(loose)}>
            {t("review.window.addAll")}
          </button>
        )}
      </div>
      {error && <div className="review-loose-error">{error}</div>}
      {!loose && !error && (
        <div className="review-loose-wait">
          <Loader2 size={12} className="spin" /> {t("review.window.looseSearching")}
        </div>
      )}
      {loose?.length === 0 && <div className="review-loose-wait">{t("review.window.looseNone")}</div>}
      {loose?.map((f) => (
        <div key={f.localPath} className="review-file-item loose" title={f.localPath}>
          {f.status === "deleted" ? <FileX size={13} /> : <StatusIcon status={f.status} />}
          <span className="review-file-name">{f.path}</span>
          <button className="link-btn" disabled={busy} onClick={() => add([f])}>
            {t("review.window.add")}
          </button>
        </div>
      ))}
    </div>
  );
}

// ---- Message de commit / description ------------------------------------------------------

function CommitMessage({ review }: { review: Review }) {
  const { authorId, cwd } = review;
  const saved = review.commitMessage ?? "";
  const [text, setText] = useState(saved);
  useEffect(() => setText(saved), [saved]);
  const queue = useAuthorQueue(authorId);
  const asking = queue.current?.kind === "commitMessage" || queue.waiting.some((x) => x.kind === "commitMessage");

  const ask = useCallback(() => {
    void enqueueAuthor(authorId, cwd, {
      task: { kind: "commitMessage" },
      prompt: () => api.reviewCommitRequest(authorId),
      record: async (prompt) => (await api.reviewCommitRead(authorId, prompt)) !== null,
    });
  }, [authorId, cwd]);

  // À l'ouverture, sans message : on le demande à l'auteur (une fois).
  const asked = useRef(false);
  useEffect(() => {
    if (!asked.current && !review.commitMessage && review.phase === "diff") {
      asked.current = true;
      ask();
    }
  }, [review.commitMessage, review.phase, ask]);

  const label = review.change !== null ? t("review.window.description") : t("review.window.commitMessage");
  const persist = () => {
    if (text !== saved) api.reviewSetCommitMessage(authorId, text).catch(() => {});
  };
  return (
    <div className="review-commit">
      <div className="review-commit-head">
        <strong>{label}</strong>
        {asking ? (
          <span className="review-commit-wait">
            <Loader2 size={12} className="spin" /> {t("review.window.authorWriting")}
          </span>
        ) : (
          <button className="link-btn" onClick={ask}>
            {t("review.window.askAuthor")}
          </button>
        )}
      </div>
      <textarea
        className="settings-textarea review-commit-text"
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={persist}
        disabled={review.phase === "approved"}
        aria-label={label}
      />
      <ApproveBar review={review} message={text} onBeforeApprove={persist} />
    </div>
  );
}

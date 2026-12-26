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

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { FileDiff as FileDiffIcon, FileX, Loader2, MessageSquarePlus, Plus, Repeat } from "lucide-react";
import {
  api,
  errorMessage,
  type Review,
  type ReviewThread,
  type VcsChangelist,
  type VcsFileDiff,
  type VcsLooseFile,
} from "../../api";
import { applyLanguage } from "../../i18n/translate";
import { t } from "../../i18n";
import { baseName } from "../../format";
import { parseUnified } from "../../diff";
import { DiffFiles, DiffToolbar, FileDiff, StatusIcon, useDiffOptions, useExternalDiff, useTurnEnd } from "../../components/DiffView";
import { EVT_REVIEW_RESUME, reviewOfAuthor, useReviews } from "./loop";
import { ReviewCostLabel } from "./ReviewCost";
import { enqueueAuthor, useAuthorQueue } from "./turns";
import { CommentComposer, ThreadView, sendThreadToAuthor } from "./ThreadView";
import { ApproveBar } from "./ApproveBar";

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
  const [draft, setDraft] = useState<Draft | null>(null);
  const options = useDiffOptions();
  const { mode, ignoreWs, fullFiles } = options;
  const isP4 = review.change !== null;
  const locked = review.phase !== "diff";

  // Seule la dernière lecture demandée s'applique (réglages changés, tour de l'auteur fini…).
  const reloadGen = useRef(0);
  const reload = useCallback(() => {
    const gen = ++reloadGen.current;
    const latest = () => gen === reloadGen.current;
    setLoading(true);
    api
      .vcsFiles(cwd, review.change, ignoreWs, fullFiles, review.queue ?? false, review.ticketOnly ? authorId : null)
      .then((f) => {
        if (!latest()) return;
        setFiles(f);
        setError(null);
        // Le code a pu bouger : les fils suivent leurs lignes.
        return api.reviewReanchor(authorId, f.map((x) => x.path));
      })
      .catch((e) => latest() && setError(errorMessage(e)))
      .finally(() => latest() && setLoading(false));
  }, [cwd, review.change, review.queue, review.ticketOnly, authorId, ignoreWs, fullFiles]);
  useEffect(reload, [reload]);
  useEffect(() => () => void ++reloadGen.current, []);
  // Fin de chaque tour de l'auteur : le diff se rafraîchit.
  useTurnEnd(authorId, reload);

  const external = useExternalDiff((path) => api.vcsOpenExternalDiff(cwd, authorId, path), (e) => setError(errorMessage(e)));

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

  const ctx: FileCtx = { review, draft, locked, onGutter, onDraft: setDraft, onSubmit: submit, onError: setError };

  return (
    <div className="review-window">
      <header className="review-header">
        <FileDiffIcon size={16} />
        <strong className="review-header-title">{t("review.window.heading", { folder: baseName(cwd) })}</strong>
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
        <DiffToolbar options={options} loading={loading} onReload={reload} />
      </header>
      <DiffFiles
        groups={files && [{ key: "all", files }]}
        options={options}
        loading={loading}
        external={external}
        error={error}
        onDismissError={() => setError(null)}
        empty={t("review.window.noFiles")}
        aside={isP4 && <LooseFiles review={review} onAdded={reload} />}
        before={
          <>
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
          </>
        }
        tags={(f) =>
          changedAfter.has(f.path) && (
            <span className="review-tag changed-after" title={t("review.window.changedAfterApprovalTitle")}>
              {t("review.window.changedAfterApproval")}
            </span>
          )
        }
        count={(f) => {
          const open = (threadsByFile.get(f.path) ?? []).filter((th) => th.status === "open").length;
          return open > 0 && <span className="review-tag count">{open}</span>;
        }}
        actions={(f) =>
          !locked && (
            <button className="link-btn" onClick={() => setDraft({ file: f.path, lines: null })}>
              <MessageSquarePlus size={12} /> {t("review.window.commentFile")}
            </button>
          )
        }
        body={(f) => <FileBody file={f} threads={threadsByFile.get(f.path) ?? []} mode={mode} ctx={ctx} />}
      />
      <footer className="review-footer">
        {/* Review de la file du Chantier : la file commit elle-même, rien n'est poussé ni soumis. */}
        {review.queue ? <p className="review-queue-note">{t(isP4 ? "review.window.queueNoteP4" : "review.window.queueNote")}</p> : <CommitMessage review={review} />}
      </footer>
    </div>
  );
}

interface FileCtx {
  review: Review;
  draft: Draft | null;
  locked: boolean;
  onGutter: (file: string, line: number, extend: boolean) => void;
  onDraft: (d: Draft | null) => void;
  onSubmit: (text: string) => void;
  onError: (m: string) => void;
}

function location(d: Draft): string {
  if (!d.lines) return d.file;
  return d.lines[0] === d.lines[1] ? `${d.file}:${d.lines[0]}` : `${d.file}:${d.lines[0]}-${d.lines[1]}`;
}

function FileBody({ file, threads, mode, ctx }: { file: VcsFileDiff; threads: ReviewThread[]; mode: "unified" | "split"; ctx: FileCtx }) {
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
      <FileDiff
        file={file}
        rows={rows}
        mode={mode}
        binaryHelp={t(file.externalDiff ? "review.window.binaryExternalHelp" : "review.window.binaryHelp")}
        slots={{ after, selected, gutter }}
      />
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

/** Choix « ce ticket seulement » de la liste des changelists (les autres sont des numéros). */
const TICKET_ONLY = "ticket";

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
      value={review.ticketOnly ? TICKET_ONLY : current}
      onChange={(e) => {
        const ticketOnly = e.target.value === TICKET_ONLY;
        api.reviewSetChange(review.authorId, ticketOnly ? current : e.target.value, ticketOnly).catch(() => {});
      }}
      aria-label={t("review.window.changelist")}
    >
      {review.ticketOnly !== undefined && <option value={TICKET_ONLY}>{t("review.window.ticketOnly", { change: current })}</option>}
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

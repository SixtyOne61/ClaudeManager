// Fenêtre de diff d'une review (spec, « Fenêtre de diff ») : liste des fichiers de la
// changelist cible, diff de chacun (unifié ou côte à côte), fichiers hors changelist (p4),
// message de commit ou description de changelist proposé par l'auteur puis modifiable.
// Le diff se rafraîchit à chaque fin de tour de l'auteur, sans perdre la position de lecture.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileDiff as FileDiffIcon, FilePlus, FileMinus, FileX, Loader2, RefreshCw, Columns2, Rows3 } from "lucide-react";
import { api, errorMessage, type Review, type VcsChangelist, type VcsFileDiff, type VcsLooseFile, type VcsStatus } from "../../api";
import { subscribeActivity } from "../../activity";
import { applyLanguage } from "../../i18n/translate";
import { t } from "../../i18n";
import { parseUnified, toSplit, type DiffRow } from "./diff";
import { reviewOfAuthor, useReviews } from "./loop";
import { enqueueAuthor, useAuthorQueue } from "./turns";

type Mode = "unified" | "split";
const MODE_PREF = "claudeManager.reviewDiffMode";

function loadMode(): Mode {
  try {
    return localStorage.getItem(MODE_PREF) === "split" ? "split" : "unified";
  } catch {
    return "unified";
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

function ReviewScreen({ review }: { review: Review }) {
  const { authorId, cwd } = review;
  const [files, setFiles] = useState<VcsFileDiff[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<Mode>(loadMode);
  const isP4 = review.change !== null;

  const reload = useCallback(() => {
    setLoading(true);
    api
      .vcsFiles(cwd, review.change)
      .then((f) => {
        setFiles(f);
        setError(null);
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setLoading(false));
  }, [cwd, review.change]);
  useEffect(reload, [reload]);

  // Fin de chaque tour de l'auteur : le diff se rafraîchit.
  useEffect(() => {
    let wasRunning = false;
    return subscribeActivity(authorId, (a) => {
      if (a?.state === "running") wasRunning = true;
      else if (wasRunning) {
        wasRunning = false;
        reload();
      }
    });
  }, [authorId, reload]);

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

  return (
    <div className="review-window">
      <header className="review-header">
        <FileDiffIcon size={16} />
        <strong className="review-header-title">{t("review.window.heading", { folder: folderName(cwd) })}</strong>
        {isP4 && <ChangelistPicker review={review} />}
        <span className="review-header-spacer" />
        <div className="review-mode" role="group" aria-label={t("review.window.modeLabel")}>
          <button className={"btn small" + (mode === "unified" ? " active" : "")} onClick={() => chooseMode("unified")} title={t("review.window.unified")}>
            <Rows3 size={13} /> {t("review.window.unified")}
          </button>
          <button className={"btn small" + (mode === "split" ? " active" : "")} onClick={() => chooseMode("split")} title={t("review.window.split")}>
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
          {files?.map((f) => (
            <button key={f.path} className="review-file-item" onClick={() => scrollTo(f.path)} title={f.path}>
              <StatusIcon status={f.status} />
              <span className="review-file-name">{f.path}</span>
              {f.binary && <span className="review-tag">{t("review.window.binary")}</span>}
            </button>
          ))}
          {isP4 && <LooseFiles review={review} onAdded={reload} />}
        </aside>
        <main className="review-diff">
          {error && <div className="banner warn">{error}</div>}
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
              </div>
              {f.binary ? (
                <div className="review-binary">{t("review.window.binaryHelp")}</div>
              ) : (
                <FileDiffBody diff={f.diff} mode={mode} />
              )}
            </section>
          ))}
        </main>
      </div>
      <footer className="review-footer">
        <CommitMessage review={review} />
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

// ---- Diff d'un fichier --------------------------------------------------------------------

function FileDiffBody({ diff, mode }: { diff?: string; mode: Mode }) {
  const rows = useMemo(() => parseUnified(diff), [diff]);
  if (rows.length === 0) return <div className="review-binary">{t("review.window.noChange")}</div>;
  return mode === "split" ? <SplitDiff rows={rows} /> : <UnifiedDiff rows={rows} />;
}

function UnifiedDiff({ rows }: { rows: DiffRow[] }) {
  return (
    <table className="review-table unified">
      <colgroup>
        <col className="review-col-ln" />
        <col className="review-col-ln" />
        <col />
      </colgroup>
      <tbody>
        {rows.map((r, i) =>
          r.kind === "hunk" ? (
            <tr key={i} className="review-hunk">
              <td colSpan={3}>{r.text}</td>
            </tr>
          ) : (
            <tr key={i} className={"review-row " + r.kind}>
              <td className="review-ln">{r.old ?? ""}</td>
              <td className="review-ln">{r.new ?? ""}</td>
              <td className="review-code">
                <span className="review-op">{r.kind === "add" ? "+" : r.kind === "del" ? "-" : " "}</span>
                {r.text}
              </td>
            </tr>
          ),
        )}
      </tbody>
    </table>
  );
}

function SplitDiff({ rows }: { rows: DiffRow[] }) {
  const split = useMemo(() => toSplit(rows), [rows]);
  const cell = (r: DiffRow | null, side: "old" | "new") => (
    <Fragment>
      <td className={"review-ln" + (r ? "" : " empty")}>{r ? (side === "old" ? r.old : r.new) : ""}</td>
      <td className={"review-code" + (r ? " " + r.kind : " empty")}>{r?.text ?? ""}</td>
    </Fragment>
  );
  return (
    <table className="review-table split">
      <colgroup>
        <col className="review-col-ln" />
        <col />
        <col className="review-col-ln" />
        <col />
      </colgroup>
      <tbody>
        {split.map((s, i) =>
          s.hunk ? (
            <tr key={i} className="review-hunk">
              <td colSpan={4}>{s.hunk.text}</td>
            </tr>
          ) : (
            <tr key={i} className="review-row">
              {cell(s.left, "old")}
              {cell(s.right, "new")}
            </tr>
          ),
        )}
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
  const asking = queue.current === "" || queue.waiting.includes(null);

  const ask = useCallback(() => {
    void enqueueAuthor(authorId, cwd, {
      threadId: null,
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
        onBlur={() => text !== saved && api.reviewSetCommitMessage(authorId, text).catch(() => {})}
        aria-label={label}
      />
    </div>
  );
}

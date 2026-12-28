// Fenêtre de diff d'une review (spec, « Fenêtre de diff » et « Fils de commentaire ») : liste
// des fichiers de la changelist cible, diff de chacun (unifié ou côte à côte) avec ses fils de
// commentaire sur place, fichiers hors changelist (p4), message de commit ou description de
// changelist proposé par l'auteur puis modifiable.
//
// Commenter : « + » dans la marge d'une ligne (Maj+clic sur une autre ligne du même fichier
// pour une plage), ou « Commenter le fichier ». Le commentaire part tout de suite chez
// l'auteur, par sa file d'attente ; sa réponse s'affiche dans le fil.
// Au-dessus des fichiers, la liste des fils ouverts ; N et P passent de l'un à l'autre.
// Fichiers dans l'ordre de lecture, certains repliés d'office (src-tauri/src/changes_triage.rs et
// fileFold.ts). Aller à un fil déplie son fichier.
// Lu : case par fichier (components/ReadMarks.tsx), sans effet sur Approuver.
// Le diff se rafraîchit (et les fils se ré-ancrent) à chaque fin de tour de l'auteur, sans
// perdre la position de lecture.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { FileDiff as FileDiffIcon, Loader2, MessageSquarePlus, Repeat } from "lucide-react";
import {
  api,
  errorMessage,
  type Review,
  type ReviewThread,
  type VcsChangelist,
  type VcsFileDiff,
} from "../../api";
import { applyLanguage } from "../../i18n/translate";
import { t } from "../../i18n";
import { baseName } from "../../format";
import { DiffFiles, DiffToolbar, foldLabel, useDiffOptions, useExternalDiff, useReadingKeys, useTurnEnd } from "../../components/DiffView";
import { LooseFiles } from "../../components/LooseFiles";
import { ReadCheckbox, ReadCount, ReadTag, useReadMarks } from "../../components/ReadMarks";
import { EVT_REVIEW_RESUME, reviewOfAuthor, useReviews } from "./loop";
import { ReviewCostLabel } from "./ReviewCost";
import { enqueueAuthor, useAuthorQueue } from "./turns";
import { CommentedFile, newDraft, type CommentCtx, type Draft } from "./CommentedFile";
import { ThreadView, type ThreadHost } from "./ThreadView";
import type { ThreadFolds } from "./threadFold";
import { autoFold, isFileOpen } from "./fileFold";
import { ThreadList } from "./ThreadList";
import { sortThreads, stepThread } from "./threadOrder";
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
  // Une nouvelle review du même auteur repart de zéro.
  return <ReviewScreen key={review.startedAt} review={review} />;
}

/** Envoie le dernier message de l'utilisateur d'un fil à l'auteur (via sa file d'attente). */
function sendThreadToAuthor(review: Review, threadId: string): Promise<boolean> {
  return enqueueAuthor(review.authorId, review.cwd, {
    task: { kind: "thread", threadId },
    prompt: () => api.reviewThreadPrompt(review.authorId, threadId),
    record: (prompt) => api.reviewThreadReplyRead(review.authorId, threadId, prompt),
  });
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
  /** Close, ses marques « Lu » sont supprimées. */
  const closed = review.phase !== "loop" && review.phase !== "diff";

  // Seule la dernière lecture demandée s'applique (réglages changés, tour de l'auteur fini…).
  const reloadGen = useRef(0);
  const reload = useCallback(() => {
    const gen = ++reloadGen.current;
    const latest = () => gen === reloadGen.current;
    setLoading(true);
    api
      .vcsFiles(cwd, review.change, authorId, review.ticketOnly ?? false, review.queue ?? false, ignoreWs, fullFiles)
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

  /** Fichiers dépliés ou repliés par l'utilisateur, tant que la fenêtre est ouverte. */
  const [fileFolds, setFileFolds] = useState<ReadonlyMap<string, boolean>>(new Map());
  const setFileOpen = (path: string, open: boolean) => setFileFolds((m) => new Map(m).set(path, open));
  const { stateOf, setRead } = useReadMarks<VcsFileDiff>({
    keyOf: (f) => f.path,
    save: (file, fingerprint) => api.reviewSetRead(authorId, file, fingerprint),
    // La case décide du repli : un choix précédent ne compte plus.
    onSet: (file) =>
      setFileFolds((m) => {
        const next = new Map(m);
        next.delete(file);
        return next;
      }),
    onError: (e) => setError(errorMessage(e)),
  });
  const isRead = (f: VcsFileDiff) => stateOf(f) === "read";
  const startDraft = (file: string, lines: Draft["lines"]) => {
    setDraft(newDraft(file, lines));
    // Le formulaire est dans le diff : il ne doit ni être replié, ni le devenir.
    setFileOpen(file, true);
  };

  /** « + » dans la marge : nouvelle ligne, ou (Maj) extension de la plage en cours. */
  const onGutter = (file: string, line: number, extend: boolean) => {
    if (extend && draft?.file === file && draft.lines) setDraft({ ...draft, lines: [Math.min(draft.lines[0], line), Math.max(draft.lines[1], line)] });
    else startDraft(file, [line, line]);
  };

  const typed = useRef(new Map<string, string>()).current;
  const folds = useRef<ThreadFolds>(new Map()).current;
  const submit = async (text: string) => {
    if (!draft) return;
    try {
      const { review: r, threadId } = await api.reviewAddComment(authorId, draft.file, draft.lines, text);
      // Le fil que l'utilisateur vient d'ouvrir reste déplié, pour voir arriver la réponse.
      folds.set(threadId, true);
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
  const threadsOf = (path: string) => threadsByFile.get(path) ?? [];
  const isOpen = (f: VcsFileDiff) => isFileOpen(f, threadsOf(f.path), fileFolds, typed, isRead(f));
  /** Déplie le fichier d'un fil, et le garde déplié même si plus aucun fil n'y est ouvert. */
  const openFileOf = (threadId: string) => {
    const file = review.threads.find((th) => th.id === threadId)?.file;
    if (file !== undefined) setFileOpen(file, true);
  };
  const orphanThreads = review.threads.filter((th) => !files?.some((f) => f.path === th.file));
  const unresolved = review.threads.filter((th) => th.status === "open").length;

  // Sans les fichiers, aucun fil n'est affiché : rien à lister.
  const sorted = useMemo(() => (files ? sortThreads(review.threads, files.map((f) => f.path)) : []), [review.threads, files]);
  /** Dernier fil atteint par la liste ou par N et P. */
  const [current, setCurrent] = useState<string | null>(null);
  /** Fil à amener à l'écran. */
  const [focused, setFocused] = useState<string | null>(null);
  const goTo = (threadId: string | null) => {
    if (threadId === null) return;
    // Replié, son fichier n'affiche pas ses fils.
    openFileOf(threadId);
    setCurrent(threadId);
    setFocused(threadId);
  };
  useReadingKeys({
    n: () => goTo(stepThread(sorted, current, 1)),
    p: () => goTo(stepThread(sorted, current, -1)),
  });

  const queue = useAuthorQueue(authorId);
  const host: ThreadHost = {
    locked,
    queue,
    labels: { author: t("review.thread.author"), answering: t("review.thread.answering"), commentPlaceholder: t("review.thread.commentPlaceholder") },
    typed,
    folds,
    reply: async (threadId, text) => {
      // Pour voir arriver la réponse, même si le fil devient obsolète entre-temps.
      openFileOf(threadId);
      void sendThreadToAuthor(await api.reviewReply(authorId, threadId, text), threadId);
    },
    setResolved: (threadId, resolved) => {
      // Son dernier fil résolu, un fichier de lock se replierait sous les yeux de l'utilisateur.
      openFileOf(threadId);
      return api.reviewSetResolved(authorId, threadId, resolved);
    },
    onError: setError,
    focused,
    onFocused: () => setFocused(null),
  };
  const ctx: CommentCtx = { host, draft, onGutter, onDraft: setDraft, onSubmit: submit };

  return (
    <div className="review-window">
      <header className="review-header">
        <FileDiffIcon size={16} />
        <strong className="review-header-title">{t("review.window.heading", { folder: baseName(cwd) })}</strong>
        {isP4 && <ChangelistPicker review={review} />}
        <span className="review-tag">{t("review.window.openThreads", { count: unresolved })}</span>
        {!!files?.length && <ReadCount states={files.map(stateOf)} />}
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
        list={<ThreadList threads={sorted} current={current} authorLabel={host.labels.author} onPick={goTo} />}
        aside={isP4 && <LooseFiles cwd={cwd} add={(files) => api.vcsAddToChangelist(cwd, review.change ?? "default", files)} onAdded={reload} />}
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
                    <ThreadView key={th.id} host={host} thread={th} />
                  ))}
                </div>
              </section>
            )}
          </>
        }
        reading={closed ? undefined : { isRead, markRead: (f) => setRead(f, true) }}
        folding={{
          isFoldable: (f) => f.folded !== null || isRead(f),
          reason: (f) => {
            const reason = autoFold(f, threadsOf(f.path), typed);
            return reason && foldLabel(reason);
          },
          isUnfolded: isOpen,
          toggleUnfolded: (f) => setFileOpen(f.path, !isOpen(f)),
        }}
        tags={(f) => (
          <>
            {changedAfter.has(f.path) && (
              <span className="review-tag changed-after" title={t("review.window.changedAfterApprovalTitle")}>
                {t("review.window.changedAfterApproval")}
              </span>
            )}
            <ReadTag state={stateOf(f)} />
          </>
        )}
        count={(f) => {
          const open = threadsOf(f.path).filter((th) => th.status === "open").length;
          return open > 0 && <span className="review-tag count">{open}</span>;
        }}
        actions={(f) => (
          <>
            {!locked && (
              <button className="link-btn" onClick={() => startDraft(f.path, null)}>
                <MessageSquarePlus size={12} /> {t("review.window.commentFile")}
              </button>
            )}
            {!closed && <ReadCheckbox state={stateOf(f)} onChange={(read) => setRead(f, read)} />}
          </>
        )}
        body={(f) => (
          <CommentedFile
            file={f}
            threads={threadsOf(f.path)}
            mode={mode}
            binaryHelp={t(f.externalDiff ? "review.window.binaryExternalHelp" : "review.window.binaryHelp")}
            ctx={ctx}
          />
        )}
      />
      <footer className="review-footer">
        {/* Review de la file du Chantier : la file commit elle-même, rien n'est poussé ni soumis. */}
        {review.queue ? <p className="review-queue-note">{t(isP4 ? "review.window.queueNoteP4" : "review.window.queueNote")}</p> : <CommitMessage review={review} />}
      </footer>
    </div>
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

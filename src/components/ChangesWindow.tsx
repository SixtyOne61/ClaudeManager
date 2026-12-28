// Fenêtre Changements (.scratch/changements/spec.md, « Fenêtre ») : ce qu'une conversation a
// modifié, en entier ou pendant un tour. Même affichage que la review (DiffView.tsx), sans
// reviewer ni Approuver. Le diff se rafraîchit à la fin de chaque tour. En Perforce : toute la
// conversation seulement, avec l'encart « Hors changelist » de la review.
//
// Commenter : comme dans une review, mais par des fils à part (src/changeThreads.ts), bloqués
// pendant la boucle automatique d'une review de cette conversation.
//
// Lu : case par fichier, pour toute la conversation (src-tauri/src/changes_read.rs).
//
// Pourquoi ? : pose une question toute faite sur un bloc, dans un fil ; un second clic y ramène.
//
// Raison de chaque bloc : retrouvée dans la conversation, après l'affichage du diff (ChangesWhy.tsx).
//
// Ordre des fichiers et repli d'office : décidés par le cœur (src-tauri/src/changes_triage.rs).

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, FileDiff as FileDiffIcon, Loader2, MessageCircleQuestion, MessageSquarePlus } from "lucide-react";
import { api, errorMessage, type ChangeBlock, type ChangedFile, type Changes, type ChangesTurn, type ReviewThread } from "../api";
import { isAgentBusy, useActivities } from "../activity";
import { blocksOf, byOrigin, onChangesScope, placeReasons, readState, sameDiffs, showPassage, turnLabel, useVcsKind, type ChangesTarget, type ShownBlock } from "../changes";
import { askedThread, findShown, fullPath, onThreadsChanged, placeThread, questionOn, samePath, shownText, useThreadQueue } from "../changeThreads";
import { parseUnified, type DiffRow } from "../diff";
import { t } from "../i18n";
import { applyLanguage } from "../i18n/translate";
import { CommentedFile, location, newDraft, type CommentCtx, type Draft } from "../modules/review/CommentedFile";
import { useReviews } from "../modules/review/loop";
import { ThreadView, type ThreadHost } from "../modules/review/ThreadView";
import type { ThreadFolds } from "../modules/review/threadFold";
import { EMPTY_QUEUE } from "../modules/review/turns";
import { ChangesWhy } from "./ChangesWhy";
import { DiffFiles, DiffToolbar, keepInView, useDiffOptions, useExternalDiff, useTurnEnd } from "./DiffView";
import { LooseFiles } from "./LooseFiles";

const FOLD_KEY = { lock: "changes.fold.lock", generated: "changes.fold.generated", whitespace: "diff.wsOnly" } as const;

export function ChangesWindow({ target }: { target: ChangesTarget }) {
  // Langue de l'interface, comme la fenêtre principale.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    api
      .getConfig()
      .then((c) => applyLanguage(c.language))
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    document.title = t("changes.windowTitle", { title: target.title });
  }, [ready, target.title]);
  return ready ? <ChangesScreen target={target} /> : null;
}

function ChangesScreen({ target: { sessionId, cwd, title, turn: initialTurn } }: { target: ChangesTarget }) {
  const options = useDiffOptions();
  const { ignoreWs, fullFiles, mode } = options;
  /** Tour affiché ; null : toute la conversation. */
  const [turn, setTurn] = useState<number | null>(initialTurn);
  const [turns, setTurns] = useState<ChangesTurn[]>([]);
  const [changes, setChanges] = useState<Changes | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Échec de l'outil externe, effacé d'un clic. */
  const [openError, setOpenError] = useState<string | null>(null);
  const activity = useActivities().get(sessionId);
  const busy = isAgentBusy(activity);
  const vcs = useVcsKind(cwd);
  const isP4 = vcs === "p4";
  /** Recherche « Hors changelist » : refaite avec « Rafraîchir » seulement, elle peut être lente. */
  const [looseSearch, setLooseSearch] = useState(0);

  // Seule la dernière lecture demandée s'applique.
  const filesGen = useRef(0);
  const loadFiles = useCallback(() => {
    const gen = ++filesGen.current;
    const latest = () => gen === filesGen.current;
    setLoading(true);
    api
      .changesFiles(sessionId, cwd, turn, ignoreWs, fullFiles)
      .then((c) => {
        if (!latest()) return;
        setChanges(c);
        setError(null);
      })
      .catch((e) => latest() && setError(errorMessage(e)))
      .finally(() => latest() && setLoading(false));
  }, [sessionId, cwd, turn, ignoreWs, fullFiles]);
  useEffect(loadFiles, [loadFiles]);

  const turnsGen = useRef(0);
  const loadTurns = useCallback(() => {
    const gen = ++turnsGen.current;
    api.changesTurns(sessionId).then(
      (list) => gen === turnsGen.current && setTurns(list),
      (e) => gen === turnsGen.current && setError(errorMessage(e)),
    );
  }, [sessionId]);
  // Un tour commence ou finit : la liste change.
  useEffect(loadTurns, [loadTurns, busy]);
  useEffect(
    () => () => {
      filesGen.current++;
      turnsGen.current++;
    },
    [],
  );

  const reload = () => {
    loadFiles();
    loadTurns();
  };
  useTurnEnd(sessionId, reload);
  const refresh = () => {
    reload();
    setLooseSearch((n) => n + 1);
  };

  // Raisons, relues seulement quand les changements eux-mêmes ont bougé.
  const [reasons, setReasons] = useState<Record<string, ChangeBlock[]>>({});
  const explained = useRef<Changes | null>(null);
  const reasonsGen = useRef(0);
  useEffect(() => {
    if (sameDiffs(explained.current, changes)) return;
    explained.current = changes;
    const gen = ++reasonsGen.current;
    if (!changes?.files.length) return setReasons({});
    api.changesReasons(sessionId, cwd, turn).then(
      (r) => gen === reasonsGen.current && setReasons(r),
      (e) => {
        if (gen !== reasonsGen.current) return;
        // Redemandées à la prochaine lecture, même sans changement.
        explained.current = null;
        setReasons({});
        setOpenError(errorMessage(e));
      },
    );
  }, [sessionId, cwd, changes, turn]);

  const [threads, setThreads] = useState<ReviewThread[]>([]);
  /** `anchor` : texte des lignes commentées, tel qu'affiché. */
  const [draft, setDraft] = useState<(Draft & { anchor: string[] }) | null>(null);
  const [commentError, setCommentError] = useState<string | null>(null);
  const { queue, send } = useThreadQueue(sessionId, cwd);
  const locked = [...useReviews().values()].some((r) => r.phase === "loop" && (r.authorId === sessionId || r.reviewerId === sessionId));

  const root = changes?.root ?? "";
  const rowsOf = (list: Changes | null, path: string) => {
    const file = list?.files.find((f) => f.path === path);
    return parseUnified(file?.view ?? file?.diff);
  };
  // Relus avec les fichiers. Eux seuls disent, pour toute la conversation, si un fil a encore son code.
  useEffect(() => {
    if (!changes) return;
    let live = true;
    const read = turn === null ? api.changesReanchor(sessionId, changes.files.map((f) => fullPath(changes.root ?? "", f.path))) : api.changesThreads(sessionId);
    read.then((list) => live && setThreads(list)).catch((e) => live && setCommentError(errorMessage(e)));
    // Le commentaire en cours de rédaction suit ses lignes.
    setDraft((d) => {
      if (!d?.lines) return d;
      const start = findShown(rowsOf(changes, d.file), d.anchor, d.lines[0]);
      return start === null ? d : { ...d, lines: [start, start + d.lines[1] - d.lines[0]] };
    });
    return () => {
      live = false;
    };
  }, [sessionId, changes, turn]);
  useEffect(() => onThreadsChanged(sessionId, setThreads), [sessionId]);

  const onGutter = (file: string, line: number, extend: boolean) =>
    setDraft((d) => {
      const rows = rowsOf(changes, file);
      if (extend && d?.file === file && d.lines) {
        const lines: [number, number] = [Math.min(d.lines[0], line), Math.max(d.lines[1], line)];
        const anchor = shownText(rows, lines);
        // Des lignes entre les deux ne sont pas affichées : la plage repart de celle-ci.
        if (anchor) return { ...d, lines, anchor };
      }
      return { ...newDraft(file, [line, line]), body: d?.file === file ? d.body : { text: "" }, anchor: shownText(rows, [line, line]) ?? [] };
    });
  const typed = useRef(new Map<string, string>()).current;
  const folds = useRef<ThreadFolds>(new Map()).current;
  const submit = async (text: string) => {
    if (!draft) return;
    try {
      const { threadId } = await api.changesAddComment(sessionId, fullPath(root, draft.file), draft.lines && { range: draft.lines, text: draft.anchor }, text, false);
      // Le fil que l'utilisateur vient d'ouvrir reste déplié, pour voir arriver la réponse.
      folds.set(threadId, true);
      setDraft(null);
      send(threadId);
    } catch (e) {
      setCommentError(errorMessage(e));
    }
  };

  /** Fil à amener à l'écran. */
  const [focused, setFocused] = useState<string | null>(null);
  const asking = useRef(false);
  const ask = async (f: ChangedFile, rows: DiffRow[], block: ShownBlock) => {
    // Double clic : une seule question.
    if (asking.current) return;
    asking.current = true;
    const file = fullPath(root, f.path);
    const question = questionOn(rows, block, f.status);
    try {
      // Relus : les fils affichés peuvent ne pas être encore chargés.
      const known = (await api.changesThreads(sessionId)).filter((th) => samePath(th.file, file));
      const asked = askedThread(known, question, rows, turn === null);
      if (asked) return setFocused(asked.id);
      const { threads: next, threadId } = await api.changesAddComment(sessionId, file, question.lines, question.text, true);
      setThreads(next);
      setFocused(threadId);
      send(threadId);
    } catch (e) {
      setCommentError(errorMessage(e));
    } finally {
      asking.current = false;
    }
  };

  const host: ThreadHost = {
    locked,
    queue: queue ?? EMPTY_QUEUE,
    labels: { author: t("changes.thread.author"), answering: t("changes.thread.answering"), commentPlaceholder: t("changes.thread.placeholder") },
    typed,
    folds,
    reply: async (threadId, text) => {
      await api.changesReply(sessionId, threadId, text);
      send(threadId);
    },
    setResolved: (threadId, resolved) => api.changesSetResolved(sessionId, threadId, resolved),
    resend: queue ? send : undefined,
    onError: setCommentError,
    focused,
    onFocused: () => setFocused(null),
  };
  const ctx: CommentCtx = { host, draft, onGutter, onDraft: (d) => d === null && setDraft(null), onSubmit: submit };
  const threadsOf = (path: string) => threads.filter((th) => samePath(th.file, fullPath(root, path)));
  // Un tour ne montre que les fils de ses fichiers.
  const orphans = changes && turn === null ? threads.filter((th) => !changes.files.some((f) => samePath(th.file, fullPath(root, f.path)))) : [];
  const openThreads = threads.filter((th) => th.status === "open").length;

  // Choix de l'utilisateur dans cette fenêtre, par chemin complet : ils l'emportent sur les fichiers
  // affichés, lus avant ou pendant l'enregistrement.
  const [choices, setChoices] = useState<ReadonlyMap<string, string | null>>(new Map());
  /** Fichiers lus ou repliés d'office, dépliés quand même. */
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const setOpen = (file: string, open: boolean) =>
    setUnfolded((s) => {
      const next = new Set(s);
      if (open) next.add(file);
      else next.delete(file);
      return next;
    });
  const stateOf = (f: ChangedFile) => readState(f, choices.get(fullPath(root, f.path)));
  // Enregistrés l'un après l'autre : le dernier clic l'emporte.
  const saving = useRef<Promise<void>>(Promise.resolve());
  /** Derniers choix enregistrés : les fichiers affichés peuvent avoir été lus avant. */
  const saved = useRef(new Map<string, string | null>()).current;
  const setRead = (f: ChangedFile, read: boolean) => {
    const file = fullPath(root, f.path);
    const choice = read ? f.fingerprint : null;
    setChoices((m) => new Map(m).set(file, choice));
    setOpen(file, false);
    saving.current = saving.current
      .then(() => api.changesSetRead(sessionId, file, choice))
      .then(() => void saved.set(file, choice))
      .catch((e) => {
        setOpenError(errorMessage(e));
        // Pas enregistré : retour à ce qui l'est, sauf autre clic depuis.
        setChoices((m) => {
          if (m.get(file) !== choice) return m;
          const next = new Map(m);
          const last = saved.get(file);
          if (last === undefined) next.delete(file);
          else next.set(file, last);
          return next;
        });
      });
  };
  const tracked = turn === null && !!changes?.files.length;
  const readCount = tracked ? changes.files.filter((f) => stateOf(f) === "read").length : 0;

  const chooseTurn = (next: number | null) => {
    setTurn(next);
    setDraft(null);
    setFocused(null);
    // Les fichiers d'une autre étendue ne restent pas sous le nouveau choix.
    setChanges(null);
    setError(null);
    setOpenError(null);
  };
  // « Voir » ou « Changements » cliqué dans la fenêtre principale, celle-ci étant déjà ouverte.
  const onScope = useRef(chooseTurn);
  onScope.current = (next) => {
    if (next !== turn) chooseTurn(next);
  };
  useEffect(() => onChangesScope(sessionId, (next) => onScope.current(next)), [sessionId]);

  const external = useExternalDiff((path) => api.changesOpenExternalDiff(sessionId, cwd, turn, path), (e) => setOpenError(errorMessage(e)));

  const groups = useMemo(() => {
    if (!changes) return null;
    const { tools, uncertain } = byOrigin(changes.files);
    const list = [{ key: "tools", files: tools }];
    if (uncertain.length === 0) return list;
    return [...list, { key: "uncertain", title: t("changes.uncertain", { count: uncertain.length }), help: t("changes.uncertainHelp"), files: uncertain }];
  }, [changes]);
  const lastId = turns[turns.length - 1]?.id;

  return (
    <div className="review-window">
      <header className="review-header">
        <FileDiffIcon size={16} />
        <strong className="review-header-title changes-title" title={title}>
          {t("changes.heading", { title })}
        </strong>
        {vcs !== undefined && !isP4 && (
          <select
            className="select changes-scope"
            value={turn ?? ""}
            onChange={(e) => chooseTurn(e.target.value ? Number(e.target.value) : null)}
            aria-label={t("changes.scope")}
            title={t("changes.scope")}
          >
            <option value="">{t("changes.scopeAll")}</option>
            {/* Le plus récent d'abord. */}
            {[...turns].reverse().map((x) => (
              <option key={x.id} value={x.id}>
                {turnLabel(x, busy && x.id === lastId)}
              </option>
            ))}
          </select>
        )}
        {openThreads > 0 && <span className="review-tag">{t("changes.openThreads", { count: openThreads })}</span>}
        {tracked && <span className="review-tag">{t("changes.readCount", { count: readCount, total: changes.files.length })}</span>}
        <span className="review-header-spacer" />
        <DiffToolbar options={options} loading={loading} onReload={refresh} />
      </header>
      <DiffFiles
        groups={groups}
        options={options}
        loading={loading}
        external={external}
        error={commentError ?? openError ?? error}
        onDismissError={() => {
          setCommentError(null);
          setOpenError(null);
        }}
        empty={t(isP4 ? "changes.emptyP4" : changes?.root == null ? "changes.noTurn" : turn === null ? "changes.emptyAll" : "changes.emptyTurn")}
        aside={isP4 && <LooseFiles key={looseSearch} cwd={cwd} add={(files) => api.changesAddToChangelist(sessionId, cwd, files)} onAdded={loadFiles} />}
        before={
          <>
            {isP4 && <p className="changes-note">{t("changes.p4Note")}</p>}
            {locked && (
              <div className="banner changes-gone" role="status">
                {t("changes.reviewLoop")}
              </div>
            )}
            {!changes && loading && (
              <div className="review-empty changes-loading">
                <Loader2 size={14} className="spin" /> {t("changes.loading")}
              </div>
            )}
            {changes?.gone.map((path) => (
              <div key={path} className="banner warn review-error changes-gone">
                {t("changes.gone", { path })}
              </div>
            ))}
            {orphans.length > 0 && (
              <section className="review-file">
                <div className="review-file-header">{t("changes.otherThreads")}</div>
                <div className="review-threads">
                  {orphans.map((th) => (
                    <ThreadView key={th.id} host={host} thread={th} place={location(th.file, th.lines)} />
                  ))}
                </div>
              </section>
            )}
          </>
        }
        reading={
          tracked
            ? {
                isRead: (f) => stateOf(f) === "read",
                markRead: (f) => setRead(f, true),
              }
            : undefined
        }
        folding={{
          isFoldable: (f) => f.folded !== null || stateOf(f) === "read",
          reason: (f) => f.folded && t(FOLD_KEY[f.folded]),
          isUnfolded: (f) => unfolded.has(fullPath(root, f.path)),
          toggleUnfolded: (f) => setOpen(fullPath(root, f.path), !unfolded.has(fullPath(root, f.path))),
        }}
        tags={(f) => {
          const state = stateOf(f);
          if (state === "read") return <Check size={12} className="changes-read-mark" aria-label={t("changes.readMark")} />;
          return state === "stale" && <span className="review-tag" title={t("changes.stale")}>{t("changes.staleShort")}</span>;
        }}
        count={(f) => {
          const open = threadsOf(f.path).filter((th) => th.status === "open").length;
          return open > 0 && <span className="review-tag count">{open}</span>;
        }}
        actions={(f) => {
          const state = stateOf(f);
          const comment = () => {
            setDraft({ ...newDraft(f.path, null), anchor: [] });
            // Le formulaire est dans le diff, qui peut être replié.
            setOpen(fullPath(root, f.path), true);
          };
          return (
            <>
              {!locked && (
                <button className="link-btn" onClick={comment}>
                  <MessageSquarePlus size={12} /> {t("review.window.commentFile")}
                </button>
              )}
              {state === "stale" && <span className="review-tag changes-stale">{t("changes.stale")}</span>}
              {f.fingerprint && (
                <label className="checkbox changes-read" title={t("changes.readTitle")}>
                  <input type="checkbox" checked={state === "read"} onChange={(e) => {
                      keepInView(e.target);
                      setRead(f, e.target.checked);
                    }} />
                  {t("changes.read")}
                </label>
              )}
            </>
          );
        }}
        body={(f) => (
          <CommentedFile
            file={f}
            threads={threadsOf(f.path)}
            mode={mode}
            binaryHelp={t(f.externalDiff ? "changes.binaryExternalHelp" : "changes.binaryHelp")}
            ctx={ctx}
            rangeOf={(th, rows) => placeThread(th, rows, turn === null)}
            notesOf={(rows) => {
              const placed = placeReasons(rows, reasons[f.path] ?? []);
              const show = (place: { line: number; uuid: string | null }) => void showPassage({ sessionId, ...place }).catch((e) => setOpenError(errorMessage(e)));
              const blocks = new Map(locked ? [] : blocksOf(rows).map((b) => [b.note, b]));
              return new Map(
                [...new Set([...blocks.keys(), ...placed.keys()])].map((row) => {
                  const block = blocks.get(row);
                  const reason = placed.get(row);
                  return [
                    row,
                    <>
                      {block && (
                        <button className="link-btn changes-ask" onClick={() => void ask(f, rows, block)} title={t("changes.ask.title")}>
                          <MessageCircleQuestion size={12} /> {t("changes.ask")}
                        </button>
                      )}
                      {reason && <ChangesWhy reasons={reason.reasons} onShow={show} />}
                    </>,
                  ];
                }),
              );
            }}
          />
        )}
      />
    </div>
  );
}

// Affichage d'un diff, commun à la fenêtre de review (src/modules/review/ReviewWindow.tsx) et à
// celle des Changements (ChangesWindow.tsx) : liste des fichiers et diff de chacun, unifié ou côte
// à côte, blancs ignorés, fichier entier, outil de diff externe.
//
// - useDiffOptions()       choix d'affichage (le mode et les blancs sont retenus, pour les deux fenêtres)
// - useExternalDiff(…)     « Ouvrir le diff » avec l'outil externe
// - useTurnEnd(id, f)      appelle `f` à chaque fin de tour d'une conversation
// - useReadingKeys(touches)  touches de lecture (L, N, P), sans effet pendant la frappe
// - <DiffToolbar>          réglages et boutons de l'en-tête
// - <DiffFiles>            liste et diffs ; chaque fenêtre y ajoute ses étiquettes et ses actions
// - <FileDiff>             diff d'un fichier, avec de quoi placer des fils entre ses lignes

import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight, Columns2, ExternalLink, FileDiff as FileDiffIcon, FileMinus, FilePlus, FileText, Loader2, RefreshCw, Rows3, Scissors } from "lucide-react";
import type { VcsFileDiff, VcsStatus } from "../api";
import { subscribeActivity } from "../activity";
import { toSplit, type DiffRow } from "../diff";
import { highlightRows, useFileHighlight } from "../highlight";
import { t } from "../i18n";
import { nextUnread } from "../changes";
import type { ThreadKind } from "../modules/review/threadOrder";
import { loadPref, readPref, savePref } from "../prefs";

type Mode = "unified" | "split";
const MODE_PREF = "claudeManager.reviewDiffMode";
const loadMode = () => loadPref<Mode>(MODE_PREF, ["split"], "unified");

const WS_PREF = "claudeManager.reviewIgnoreWhitespace";

/** Blancs ignorés par défaut. */
const loadIgnoreWs = () => readPref(WS_PREF) !== "0";

interface DiffOptions {
  mode: Mode;
  chooseMode: (m: Mode) => void;
  ignoreWs: boolean;
  toggleIgnoreWs: () => void;
  /** Fichiers montrés en entier (le choix se perd à la fermeture de la fenêtre). */
  fullFiles: string[];
  toggleFull: (path: string) => void;
}

export function useDiffOptions(): DiffOptions {
  const [mode, setMode] = useState<Mode>(loadMode);
  const [ignoreWs, setIgnoreWs] = useState(loadIgnoreWs);
  const [fullFiles, setFullFiles] = useState<string[]>([]);
  return {
    mode,
    chooseMode: (m) => {
      setMode(m);
      savePref(MODE_PREF, m);
    },
    ignoreWs,
    toggleIgnoreWs: () => {
      const next = !ignoreWs;
      setIgnoreWs(next);
      savePref(WS_PREF, next ? "1" : "0");
    },
    fullFiles,
    toggleFull: (path) => setFullFiles((l) => (l.includes(path) ? l.filter((p) => p !== path) : [...l, path])),
  };
}

interface ExternalDiff {
  /** Fichiers dont l'outil est en cours d'ouverture (~5 s au plus). */
  opening: ReadonlySet<string>;
  open: (path: string) => void;
}

export function useExternalDiff(launch: (path: string) => Promise<void>, onError: (e: unknown) => void): ExternalDiff {
  const [opening, setOpening] = useState<ReadonlySet<string>>(new Set());
  const open = (path: string) => {
    setOpening((s) => new Set(s).add(path));
    launch(path)
      .catch(onError)
      .finally(() =>
        setOpening((s) => {
          const next = new Set(s);
          next.delete(path);
          return next;
        }),
      );
  };
  return { opening, open };
}

export function useTurnEnd(sessionId: string, f: () => void) {
  const latest = useRef(f);
  latest.current = f;
  useEffect(() => {
    let wasRunning = false;
    return subscribeActivity(sessionId, (a) => {
      if (a?.state === "running") wasRunning = true;
      else if (wasRunning) {
        wasRunning = false;
        latest.current();
      }
    });
  }, [sessionId]);
}

/** Appelle l'action d'une touche seule (lettre minuscule). `null` : aucune touche. */
export function useReadingKeys(keys: Record<string, () => void> | null) {
  const latest = useRef(keys);
  latest.current = keys;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = latest.current?.[e.key.toLowerCase()];
      if (!action || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.repeat) return;
      // Pas pendant la frappe ; une case à cocher, elle, garde le focus après un clic.
      if ((e.target as Element).closest?.("textarea, select, [contenteditable], input:not([type=checkbox])")) return;
      e.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export function DiffToolbar({ options, loading, onReload }: { options: DiffOptions; loading: boolean; onReload: () => void }) {
  const { mode, chooseMode, ignoreWs, toggleIgnoreWs } = options;
  return (
    <>
      <label className="diff-ignore-ws" title={t("diff.ignoreWsTitle")}>
        <input type="checkbox" checked={ignoreWs} onChange={toggleIgnoreWs} /> {t("diff.ignoreWs")}
      </label>
      <div className="review-mode" role="group" aria-label={t("diff.modeLabel")}>
        <button className={"btn small" + (mode === "unified" ? " active" : "")} onClick={() => chooseMode("unified")}>
          <Rows3 size={13} /> {t("diff.unified")}
        </button>
        <button className={"btn small" + (mode === "split" ? " active" : "")} onClick={() => chooseMode("split")}>
          <Columns2 size={13} /> {t("diff.split")}
        </button>
      </div>
      <button className="btn small" onClick={onReload} disabled={loading} title={t("diff.refresh")}>
        {loading ? <Loader2 size={13} className="spin" /> : <RefreshCw size={13} />} {t("diff.refresh")}
      </button>
    </>
  );
}

/** Garde à l'écran le fichier de cet élément, qui va être replié : son début peut être bien plus haut. */
export function keepInView(el: HTMLElement) {
  const section = el.closest("section.review-file");
  requestAnimationFrame(() => section?.scrollIntoView({ block: "nearest" }));
}

const FOLD_KEY = { lock: "diff.foldLock", generated: "diff.foldGenerated", whitespace: "diff.wsOnly" } as const;

/** Raison affichée d'un repli d'office. */
export const foldLabel = (reason: keyof typeof FOLD_KEY) => t(FOLD_KEY[reason]);

const STATUS_KEY = { modified: "diff.modified", added: "diff.added", deleted: "diff.deleted" } as const;

export function StatusIcon({ status }: { status: VcsStatus }) {
  if (status === "added") return <FilePlus size={13} className="review-status added" />;
  if (status === "deleted") return <FileMinus size={13} className="review-status deleted" />;
  return <FileDiffIcon size={13} className="review-status modified" />;
}

/** « Ouvrir le diff » d'un fichier avec l'outil de diff externe du projet. */
function OpenDiffButton({ path, external }: { path: string; external: ExternalDiff }) {
  const busy = external.opening.has(path);
  return (
    <button className="link-btn review-open-diff" onClick={() => external.open(path)} disabled={busy} title={t("diff.openDiffTitle")}>
      {busy ? <Loader2 size={12} className="spin" /> : <ExternalLink size={12} />} {t(busy ? "diff.openingDiff" : "diff.openDiff")}
    </button>
  );
}

/** Fichiers affichés ensemble. Avec un titre, leurs diffs se replient ; la liste les garde toujours. */
interface FileGroup<F> {
  key: string;
  title?: string;
  help?: string;
  files: F[];
}

interface DiffFilesProps<F> {
  /** `null` : pas encore lus. */
  groups: FileGroup<F>[] | null;
  options: DiffOptions;
  loading: boolean;
  external: ExternalDiff;
  error: string | null;
  onDismissError?: () => void;
  /** Texte affiché quand il n'y a aucun fichier. */
  empty: ReactNode;
  /** Au-dessus de la liste des fichiers, avec son propre défilement. */
  list?: ReactNode;
  /** Sous la liste des fichiers. */
  aside?: ReactNode;
  /** Au-dessus des diffs. */
  before?: ReactNode;
  /** Étiquettes d'un fichier dans la liste : après son nom, puis en fin de ligne. */
  tags?: (f: F) => ReactNode;
  count?: (f: F) => ReactNode;
  /** Boutons de plus dans l'en-tête d'un fichier. */
  actions?: (f: F) => ReactNode;
  body: (f: F) => ReactNode;
  /** Fichiers à marquer comme lus (absent : pas de lecture suivie). */
  reading?: Reading<F>;
  /** Fichiers repliés (absent : aucun). */
  folding?: Folding<F>;
}

/** Touche L : marque le fichier affiché et passe au suivant pas encore lu. */
interface Reading<F> {
  isRead: (f: F) => boolean;
  markRead: (f: F) => void;
}

/** Un fichier replié se déplie à la demande. */
interface Folding<F> {
  isFoldable: (f: F) => boolean;
  /** Pourquoi il est replié d'office (null : il ne l'est pas). */
  reason: (f: F) => string | null;
  isUnfolded: (f: F) => boolean;
  toggleUnfolded: (f: F) => void;
}

/** Hauteur sous laquelle un fichier en haut de la zone de lecture n'est plus celui qu'on lit :
 *  moins que celle d'un fichier replié. */
const MIN_VISIBLE_PX = 24;

export function DiffFiles<F extends VcsFileDiff>(props: DiffFilesProps<F>) {
  const { groups, options, loading, external, error, onDismissError, reading, folding } = props;
  const { ignoreWs, fullFiles, toggleFull } = options;
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const fold = (key: string, on: boolean) =>
    setFolded((s) => {
      const next = new Set(s);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const fileRefs = useRef(new Map<string, HTMLElement>());
  const scrollTo = (path: string) => fileRefs.current.get(path)?.scrollIntoView({ block: "start", behavior: "smooth" });
  // Fichier où aller, une fois son groupe déplié et le fichier marqué lu replié.
  const [target, setTarget] = useState<{ path: string } | null>(null);
  useEffect(() => {
    if (target) scrollTo(target.path);
  }, [target]);
  const show = (group: string, path: string) => {
    if (folded.has(group)) fold(group, false);
    setTarget({ path });
  };

  const scroller = useRef<HTMLElement>(null);
  const markAndGoOn = () => {
    const area = scroller.current?.getBoundingClientRect();
    if (!reading || !groups || !area) return;
    const files = groups.flatMap((g) => g.files);
    const rect = (f: F) => fileRefs.current.get(f.path)?.getBoundingClientRect();
    const shown = files.find((f) => (rect(f)?.bottom ?? -Infinity) > area.top + MIN_VISIBLE_PX);
    if (!shown) return;
    // Sous la zone de lecture (bandeaux et fils au-dessus des fichiers) : pas encore vu, on y va seulement.
    const visible = rect(shown)!.top < area.bottom - MIN_VISIBLE_PX;
    if (visible && !reading.isRead(shown)) reading.markRead(shown);
    const next = visible ? (nextUnread(files, shown.path, reading.isRead) ?? shown) : shown;
    const group = groups.find((g) => g.files.includes(next));
    if (group) show(group.key, next.path);
  };
  const guided = !!reading;
  useReadingKeys(guided ? { l: markAndGoOn } : null);

  const total = groups?.reduce((n, g) => n + g.files.length, 0) ?? 0;
  const item = (g: FileGroup<F>, f: F) => (
    <div key={f.path} className="review-file-row">
      <button className="review-file-item" onClick={() => show(g.key, f.path)} title={f.path}>
        <StatusIcon status={f.status} />
        <span className="review-file-name">{f.path}</span>
        {props.tags?.(f)}
        {f.binary && <span className="review-tag">{t("diff.binary")}</span>}
        {ignoreWs && f.wsOnly && <span className="review-tag">{t("diff.wsOnly")}</span>}
        {props.count?.(f)}
      </button>
      {f.externalDiff && <OpenDiffButton path={f.path} external={external} />}
    </div>
  );
  const section = (f: F) => {
    const foldable = folding?.isFoldable(f) ? folding : null;
    const reason = folding?.reason(f);
    const open = !foldable || foldable.isUnfolded(f);
    return (
      <section
        key={f.path}
        className="review-file"
        ref={(el) => {
          if (el) fileRefs.current.set(f.path, el);
          else fileRefs.current.delete(f.path);
        }}
      >
        <div className="review-file-header">
          {foldable && (
            <button className="icon-btn bare" onClick={(e) => { keepInView(e.currentTarget); foldable.toggleUnfolded(f); }} aria-expanded={open} title={t(open ? "diff.fold" : "diff.unfold")}>
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          )}
          <StatusIcon status={f.status} />
          <span className="review-file-path">{f.path}</span>
          <span className="review-tag">{t(STATUS_KEY[f.status])}</span>
          {reason && <span className="review-tag" title={t("diff.autoFoldTitle")}>{reason}</span>}
          {!reason && ignoreWs && f.wsOnly && <span className="review-tag" title={t("diff.wsOnlyTitle")}>{t("diff.wsOnly")}</span>}
          {f.externalDiff && <OpenDiffButton path={f.path} external={external} />}
          {open && !f.binary && f.status === "modified" && (
            <button className="link-btn" onClick={() => toggleFull(f.path)} disabled={loading}>
              {fullFiles.includes(f.path) ? <><Scissors size={12} /> {t("diff.showHunks")}</> : <><FileText size={12} /> {t("diff.showFull")}</>}
            </button>
          )}
          {props.actions?.(f)}
        </div>
        {open && props.body(f)}
      </section>
    );
  };

  return (
    <div className="review-body">
      <aside className="review-side">
        {props.list}
        <div className="review-files">
          <div className="review-files-title">{t("diff.files", { count: total })}</div>
          {groups?.map((g) => (
            <Fragment key={g.key}>
              {g.title && <div className="review-files-title diff-group-name">{g.title}</div>}
              {g.files.map((f) => item(g, f))}
            </Fragment>
          ))}
          {props.aside}
        </div>
      </aside>
      <main className={"review-diff" + (guided ? " guided" : "")} ref={scroller}>
        {error && (
          <div className="banner warn review-error" onClick={onDismissError}>
            {error}
          </div>
        )}
        {props.before}
        {groups && total === 0 && !error && <div className="review-empty">{props.empty}</div>}
        {groups?.map((g) => {
          if (!g.title) return <Fragment key={g.key}>{g.files.map(section)}</Fragment>;
          const open = !folded.has(g.key);
          return (
            <section key={g.key} className="diff-group">
              <button className="diff-group-head" onClick={() => fold(g.key, open)} aria-expanded={open}>
                {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} {g.title}
              </button>
              {g.help && <p className="diff-group-help">{g.help}</p>}
              {open && g.files.map(section)}
            </section>
          );
        })}
      </main>
    </div>
  );
}

/** Ce que la review place autour des lignes d'un diff (numéros du nouveau fichier). */
interface LineSlots {
  /** Fils (et formulaire) à placer après la ligne `line`. */
  after: (line: number | null) => ReactNode;
  selected: (line: number | null) => boolean;
  /** Fil ouvert qui vise la ligne : trait dans la marge, de sa couleur. */
  mark: (line: number | null) => ThreadKind | undefined;
  gutter: (line: number | null) => ReactNode;
  /** Note d'un bloc : dans son en-tête `@@`, ou au-dessus de la ligne. */
  notes?: ReadonlyMap<DiffRow, ReactNode>;
}
const NO_SLOTS: LineSlots = { after: () => null, selected: () => false, mark: () => undefined, gutter: () => null };

const markClass = (kind: ThreadKind | undefined) => (kind ? " marked " + kind : "");

/** En-tête d'un bloc (`row`), ou note seule au-dessus d'une ligne. */
function HunkRow({ row, note, columns }: { row?: DiffRow; note: ReactNode; columns: number }) {
  return (
    <tr className="review-hunk">
      <td colSpan={columns}>
        {row?.text} {note}
      </td>
    </tr>
  );
}

/** Diff d'un fichier. `rows` : ses lignes lues ; `binaryHelp` : texte affiché pour un binaire. */
export function FileDiff({ file, rows, mode, binaryHelp, slots = NO_SLOTS }: { file: VcsFileDiff; rows: DiffRow[]; mode: Mode; binaryHelp: string; slots?: LineSlots }) {
  const highlight = useFileHighlight(file.path);
  const colored = useMemo(() => highlight && highlightRows(rows, highlight), [highlight, rows]);
  if (file.binary) return <div className="review-binary">{binaryHelp}</div>;
  if (rows.length === 0) return <div className="review-binary">{t(file.wsOnly ? "diff.wsOnlyHelp" : "diff.noChange")}</div>;
  return mode === "split" ? <SplitDiff rows={rows} colored={colored} {...slots} /> : <UnifiedDiff rows={rows} colored={colored} {...slots} />;
}

interface DiffTableProps extends LineSlots {
  rows: DiffRow[];
  /** HTML coloré des lignes ; `null` : texte brut. */
  colored: ReadonlyMap<DiffRow, string> | null;
}

/** Texte d'une ligne, coloré si `html` est donné, avec les mots modifiés surlignés quand la ligne a
 *  un vis-à-vis. `html` ne vient que de `highlightRows` : texte échappé par highlight.js. */
function RowText({ row, html }: { row: DiffRow; html: string | undefined }) {
  if (html !== undefined) return <span className="hljs" dangerouslySetInnerHTML={{ __html: html }} />;
  if (!row.segs) return <>{row.text}</>;
  return (
    <>
      {row.segs.map((s, i) => (s.changed ? <mark key={i} className="review-word">{s.text}</mark> : s.text))}
    </>
  );
}

function UnifiedDiff({ rows, colored, after, selected, mark, gutter, notes }: DiffTableProps) {
  return (
    <table className="review-table unified">
      <colgroup>
        <col className="review-col-ln" />
        <col className="review-col-ln" />
        <col />
      </colgroup>
      <tbody>
        {rows.map((r, i) => {
          const note = notes?.get(r);
          if (r.kind === "hunk") return <HunkRow key={i} row={r} note={note} columns={3} />;
          const extra = after(r.new);
          return (
            <Fragment key={i}>
              {note && <HunkRow note={note} columns={3} />}
              <tr className={"review-row " + r.kind + (selected(r.new) ? " selected" : "")}>
                <td className="review-ln">{r.old ?? ""}</td>
                <td className={"review-ln review-ln-new" + markClass(mark(r.new))}>
                  {gutter(r.new)}
                  {r.new ?? ""}
                </td>
                <td className="review-code">
                  <span className="review-op">{r.kind === "add" ? "+" : r.kind === "del" ? "-" : " "}</span>
                  <RowText row={r} html={colored?.get(r)} />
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

function SplitDiff({ rows, colored, after, selected, mark, gutter, notes }: DiffTableProps) {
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
          if (s.hunk) return <HunkRow key={i} row={s.hunk} note={notes?.get(s.hunk)} columns={4} />;
          const note = (s.left && notes?.get(s.left)) ?? (s.right && notes?.get(s.right));
          const right = s.right?.new ?? null;
          const extra = after(right);
          return (
            <Fragment key={i}>
              {note && <HunkRow note={note} columns={4} />}
              <tr className={"review-row" + (selected(right) ? " selected" : "")}>
                <td className={"review-ln" + (s.left ? "" : " empty")}>{s.left?.old ?? ""}</td>
                <td className={"review-code" + (s.left ? " " + s.left.kind : " empty")}>{s.left && <RowText row={s.left} html={colored?.get(s.left)} />}</td>
                <td className={"review-ln review-ln-new" + (s.right ? "" : " empty") + markClass(mark(right))}>
                  {gutter(right)}
                  {right ?? ""}
                </td>
                <td className={"review-code" + (s.right ? " " + s.right.kind : " empty")}>{s.right && <RowText row={s.right} html={colored?.get(s.right)} />}</td>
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

// Liste des fils d'une review, au-dessus de ses fichiers : les fils ouverts, puis les autres,
// comptés dans une ligne repliée. Ordre et navigation : threadOrder.ts.

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { ReviewThread } from "../../api";
import { baseName } from "../../format";
import { t } from "../../i18n";
import { location } from "./CommentedFile";
import { previewText } from "./threadFold";
import { ThreadStatusTag, ThreadTag } from "./ThreadView";

interface Props {
  /** Déjà triés. */
  threads: ReviewThread[];
  current: string | null;
  authorLabel: string;
  onPick: (threadId: string) => void;
}

export function ThreadList({ threads, current, authorLabel, onPick }: Props) {
  const [showClosed, setShowClosed] = useState(false);
  if (threads.length === 0) return null;
  const open = threads.filter((th) => th.status === "open");
  const closed = threads.filter((th) => th.status !== "open");
  const item = (th: ReviewThread) => <Item key={th.id} thread={th} current={th.id === current} authorLabel={authorLabel} onPick={onPick} />;
  return (
    <nav className="review-list" aria-label={t("review.list.label")}>
      <div className="review-files-title" title={t("review.list.keysTitle")}>
        {t("review.window.openThreads", { count: open.length })}
        {open.length > 0 && (
          <span className="review-list-keys">
            <kbd>N</kbd> <kbd>P</kbd>
          </span>
        )}
      </div>
      {open.map(item)}
      {closed.length > 0 && (
        <button className="review-list-closed" onClick={() => setShowClosed(!showClosed)} aria-expanded={showClosed}>
          {showClosed ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {t("review.list.closed", { count: closed.length })}
        </button>
      )}
      {showClosed && closed.map(item)}
    </nav>
  );
}

function Item({ thread, current, authorLabel, onPick }: { thread: ReviewThread; current: boolean; authorLabel: string; onPick: Props["onPick"] }) {
  const { file, lines, messages } = thread;
  const text = messages[0]?.text ?? "";
  const preview = useMemo(() => previewText(text), [text]);
  const box = useRef<HTMLButtonElement>(null);
  // Avec N et P, le fil courant peut être hors de la partie visible de la liste.
  useEffect(() => {
    if (current) box.current?.scrollIntoView({ block: "nearest" });
  }, [current]);
  return (
    <button ref={box} className={"review-list-item" + (current ? " current" : "")} aria-current={current || undefined} onClick={() => onPick(thread.id)} title={location(file, lines)}>
      <span className="review-list-place">
        <ThreadTag thread={thread} authorLabel={authorLabel} />
        <span className="review-list-file">{baseName(file)}</span>
        {/* Seules les lignes : elles restent lisibles quand le nom est coupé. */}
        {lines && <span className="review-list-lines">{location("", lines)}</span>}
        <ThreadStatusTag thread={thread} />
      </span>
      <span className="review-thread-preview">{preview}</span>
    </button>
  );
}

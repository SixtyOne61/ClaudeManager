// Un fil de commentaire dans la fenêtre de diff (spec, « Fils de commentaire ») : messages
// colorés et étiquetés par émetteur (reviewer IA, auteur IA, humain), état dans la file de
// l'auteur, réponse, résolution (par l'utilisateur seulement), repli une fois résolu.

import { useState } from "react";
import { Check, ChevronDown, ChevronRight, Loader2, RotateCcw } from "lucide-react";
import { api, errorMessage, type Review, type ReviewSeverity, type ReviewSpeaker, type ReviewThread } from "../../api";
import { t } from "../../i18n";
import { renderMarkdown } from "../../markdown";
import { enqueueAuthor, useAuthorQueue, type AuthorTask } from "./turns";

const SPEAKER_KEY = {
  reviewer: "review.thread.reviewer",
  author: "review.thread.author",
  user: "review.thread.user",
} as const satisfies Record<ReviewSpeaker, string>;

const SEVERITY_LABEL = {
  blocking: "review.severity.blocking",
  suggestion: "review.severity.suggestion",
  nit: "review.severity.nit",
} as const satisfies Record<ReviewSeverity, string>;

/** Envoie le dernier message de l'utilisateur d'un fil à l'auteur (via sa file d'attente). */
export function sendThreadToAuthor(review: Review, threadId: string): Promise<boolean> {
  return enqueueAuthor(review.authorId, review.cwd, {
    task: { kind: "thread", threadId },
    prompt: () => api.reviewThreadPrompt(review.authorId, threadId),
    record: (prompt) => api.reviewThreadReplyRead(review.authorId, threadId, prompt),
  });
}

export function ThreadView({ review, thread, onError }: { review: Review; thread: ReviewThread; onError: (m: string) => void }) {
  const resolved = thread.status === "resolved";
  const [open, setOpen] = useState(!resolved);
  const [text, setText] = useState("");
  const queue = useAuthorQueue(review.authorId);
  const isThis = (x: AuthorTask | null) => x?.kind === "thread" && x.threadId === thread.id;
  const answering = isThis(queue.current);
  const waiting = queue.waiting.some(isThis);
  const locked = review.phase !== "diff";

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    try {
      await api.reviewReply(review.authorId, thread.id, body);
      setText("");
      void sendThreadToAuthor(review, thread.id);
    } catch (e) {
      onError(errorMessage(e));
    }
  };
  const resolve = (value: boolean) => api.reviewSetResolved(review.authorId, thread.id, value).catch((e) => onError(errorMessage(e)));

  return (
    <div className={"review-thread " + thread.status}>
      <div className="review-thread-head">
        <button className="icon-btn bare" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        <span className="review-thread-id">#{thread.id}</span>
        {thread.severity && <span className={"review-tag severity " + thread.severity}>{t(SEVERITY_LABEL[thread.severity])}</span>}
        {thread.status === "obsolete" && <span className="review-tag">{t("review.thread.obsolete")}</span>}
        {resolved && <span className="review-tag resolved">{t("review.thread.resolved")}</span>}
        {thread.resolutionProposed && !resolved && <span className="review-tag proposed">{t("review.thread.proposed")}</span>}
        {!open && <span className="review-thread-preview">{thread.messages[0]?.text.split("\n")[0]}</span>}
        <span className="review-header-spacer" />
        {answering && (
          <span className="review-thread-state">
            <Loader2 size={12} className="spin" /> {t("review.thread.answering")}
          </span>
        )}
        {waiting && !answering && <span className="review-thread-state">{t("review.thread.waiting")}</span>}
        {!locked &&
          (resolved ? (
            <button className="btn small ghost" onClick={() => resolve(false)}>
              <RotateCcw size={12} /> {t("review.thread.reopen")}
            </button>
          ) : (
            <button className="btn small" onClick={() => resolve(true)} title={t("review.thread.resolveTitle")}>
              <Check size={12} /> {t("review.thread.resolve")}
            </button>
          ))}
      </div>
      {open && (
        <>
          {thread.messages.map((m, i) => (
            <div key={i} className={"review-msg " + m.speaker}>
              <span className="review-msg-who">{t(SPEAKER_KEY[m.speaker])}</span>
              <div className="review-msg-text markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(m.text) }} />
            </div>
          ))}
          {!locked && (
            <div className="review-reply">
              <textarea
                className="settings-textarea"
                rows={2}
                value={text}
                placeholder={t("review.thread.replyPlaceholder")}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    void send();
                  }
                }}
              />
              <button className="btn small primary" disabled={!text.trim()} onClick={send}>
                {t("review.thread.send")}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Rédaction d'un nouveau commentaire sous une ligne (ou un fichier). */
export function CommentComposer(props: { location: string; onSubmit: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState("");
  return (
    <div className="review-thread composer">
      <div className="review-thread-head">
        <span className="review-thread-id">{props.location}</span>
        <span className="review-header-spacer" />
        <small className="review-thread-state">{t("review.thread.rangeHelp")}</small>
      </div>
      <div className="review-reply">
        <textarea
          className="settings-textarea"
          rows={3}
          autoFocus
          value={text}
          placeholder={t("review.thread.commentPlaceholder")}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && text.trim()) {
              e.preventDefault();
              props.onSubmit(text);
            } else if (e.key === "Escape") props.onCancel();
          }}
        />
        <div className="review-reply-actions">
          <button className="btn small ghost" onClick={props.onCancel}>
            {t("common.cancel")}
          </button>
          <button className="btn small primary" disabled={!text.trim()} onClick={() => props.onSubmit(text)}>
            {t("review.thread.comment")}
          </button>
        </div>
      </div>
    </div>
  );
}

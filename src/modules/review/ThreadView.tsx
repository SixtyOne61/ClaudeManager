// Un fil de commentaire dans la fenêtre de diff d'une review ou dans celle des Changements (voir
// `ThreadHost`, que chacune fournit). Spec de la review, « Fils de commentaire » : messages
// colorés et étiquetés par émetteur (reviewer IA, auteur IA, humain), état dans la file de
// l'auteur, réponse, résolution (par l'utilisateur seulement), repli une fois résolu.

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, ChevronRight, Loader2, RotateCcw, Send } from "lucide-react";
import { errorMessage, type ReviewSeverity, type ReviewSpeaker, type ReviewThread } from "../../api";
import { t } from "../../i18n";
import { renderMarkdown } from "../../markdown";
import type { AuthorTask, QueueState } from "./turns";

const SPEAKER_KEY = {
  reviewer: "review.thread.reviewer",
  user: "review.thread.user",
} as const satisfies Record<Exclude<ReviewSpeaker, "author">, string>;

const SEVERITY_LABEL = {
  blocking: "review.severity.blocking",
  suggestion: "review.severity.suggestion",
  nit: "review.severity.nit",
} as const satisfies Record<ReviewSeverity, string>;

/** Ce que la fenêtre fournit à ses fils. */
export interface ThreadHost {
  /** Ni réponse ni résolution possible. */
  locked: boolean;
  /** File de la conversation qui répond. */
  queue: QueueState;
  /** Textes qui la nomment. */
  labels: { author: string; answering: string; commentPlaceholder: string };
  /** Réponses en cours de rédaction, par fil : un fil redessiné ailleurs dans le diff garde la sienne. */
  typed: Map<string, string>;
  /** Enregistre une réponse de l'utilisateur et l'envoie. */
  reply: (threadId: string, text: string) => Promise<void>;
  setResolved: (threadId: string, resolved: boolean) => Promise<unknown>;
  /** Renvoie un message resté sans réponse. Absent : non proposé. */
  resend?: (threadId: string) => void;
  /** Fil à déplier et à amener à l'écran, puis `onFocused`. */
  focused?: string | null;
  onFocused?: () => void;
  onError: (m: string) => void;
}

/** `place` : fichier et lignes, pour un fil affiché loin de son code. */
export function ThreadView({ host, thread, place }: { host: ThreadHost; thread: ReviewThread; place?: string }) {
  const { locked, queue, typed, onError } = host;
  const resolved = thread.status === "resolved";
  const [open, setOpen] = useState(!resolved);
  const [text, setTextState] = useState(typed.get(thread.id) ?? "");
  const setText = (value: string) => {
    typed.set(thread.id, value);
    setTextState(value);
  };
  const box = useRef<HTMLDivElement>(null);
  const focused = host.focused === thread.id;
  const { onFocused } = host;
  useEffect(() => {
    if (!focused) return;
    setOpen(true);
    box.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    onFocused?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused]);
  const isThis = (x: AuthorTask | null) => x?.kind === "thread" && x.threadId === thread.id;
  const answering = isThis(queue.current);
  const waiting = queue.waiting.some(isThis);
  const unanswered = !!host.resend && thread.pendingForAuthor && !answering && !waiting && !resolved;

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    try {
      await host.reply(thread.id, body);
      setText("");
    } catch (e) {
      onError(errorMessage(e));
    }
  };
  const resolve = (value: boolean) => host.setResolved(thread.id, value).catch((e) => onError(errorMessage(e)));

  return (
    <div className={"review-thread " + thread.status} ref={box}>
      <div className="review-thread-head">
        <button className="icon-btn bare" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        </button>
        <span className="review-thread-id">#{thread.id}</span>
        {place && <span className="review-thread-id">{place}</span>}
        {thread.severity && <span className={"review-tag severity " + thread.severity}>{t(SEVERITY_LABEL[thread.severity])}</span>}
        {thread.status === "obsolete" && <span className="review-tag">{t("review.thread.obsolete")}</span>}
        {resolved && <span className="review-tag resolved">{t("review.thread.resolved")}</span>}
        {thread.resolutionProposed && !resolved && <span className="review-tag proposed">{t("review.thread.proposed")}</span>}
        {!open && <span className="review-thread-preview">{thread.messages[0]?.text.split("\n")[0]}</span>}
        <span className="review-header-spacer" />
        {answering && (
          <span className="review-thread-state">
            <Loader2 size={12} className="spin" /> {host.labels.answering}
          </span>
        )}
        {waiting && !answering && <span className="review-thread-state">{t("review.thread.waiting")}</span>}
        {unanswered && <span className="review-thread-state">{t("review.thread.unanswered")}</span>}
        {unanswered && !locked && (
          <button className="btn small" onClick={() => host.resend?.(thread.id)} title={t("review.thread.resendTitle")}>
            <Send size={12} /> {t("review.thread.resend")}
          </button>
        )}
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
              <span className="review-msg-who">{m.speaker === "author" ? host.labels.author : t(SPEAKER_KEY[m.speaker])}</span>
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

/** Rédaction d'un nouveau commentaire sous une ligne (ou un fichier). `body` : texte en cours, gardé
 *  par l'appelant quand le formulaire change de place. */
export function CommentComposer(props: { location: string; placeholder: string; body: { text: string }; onSubmit: (text: string) => void; onCancel: () => void }) {
  const [text, setTextState] = useState(props.body.text);
  const setText = (value: string) => {
    props.body.text = value;
    setTextState(value);
  };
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
          placeholder={props.placeholder}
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

// Relecture du résumé de passation avant la création de la suite (réglage « Hand off », voir
// src/handoff.ts) : le premier message de la suite, dont seul le résumé est modifiable. La carte
// prend la place de la zone de saisie.

import { useEffect, useRef, useState } from "react";
import { Handshake } from "lucide-react";
import { acceptHandoff, cancelHandoff, handoffBlocker, type HandoffReview } from "../handoff";
import { useActivities } from "../activity";
import { t } from "../i18n";

interface Props {
  sessionId: string;
  review: HandoffReview;
  hidden: boolean;
  autoFocus: boolean;
}

export function HandoffReviewCard({ sessionId, review, hidden, autoFocus }: Props) {
  const [text, setText] = useState(review.summary);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  // La parente a repris un tour (message d'un membre de son hub…) : la fermer l'interromprait.
  const blocked = handoffBlocker(sessionId, useActivities().get(sessionId), null);

  useEffect(() => {
    if (autoFocus && !hidden) areaRef.current?.focus();
  }, [autoFocus, hidden]);

  return (
    <div className="handoff-review" role="region" aria-label={t("conversation.handoff.review.title")} hidden={hidden}>
      <div className="handoff-review-head">
        <Handshake size={14} /> {t("conversation.handoff.review.title")}
      </div>
      <small className="handoff-review-fixed">{t("conversation.handoff.review.help")}</small>
      <pre className="handoff-review-fixed">{review.before.trim()}</pre>
      <textarea
        ref={areaRef}
        className="settings-textarea"
        rows={12}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label={t("conversation.handoff.review.label")}
      />
      <pre className="handoff-review-fixed">{review.after.trim()}</pre>
      <div className="handoff-review-actions">
        <button className="btn small ghost" onClick={() => cancelHandoff(sessionId)} title={t("conversation.handoff.cancelTitle")}>
          {t("common.cancel")}
        </button>
        <button
          className="btn small primary"
          disabled={!text.trim() || !!blocked}
          onClick={() => acceptHandoff(sessionId, text)}
          title={blocked ?? t("conversation.handoff.review.createTitle")}
        >
          {t("conversation.handoff.review.create")}
        </button>
      </div>
    </div>
  );
}

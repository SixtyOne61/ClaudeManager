// Raison d'un bloc de changements (fenêtre Changements) : la demande de l'utilisateur et ce que Claude
// a écrit juste avant de le faire, retrouvés dans la conversation par le cœur
// (src-tauri/src/changes_why.rs). Repliée ; un clic la montre, un autre les modifications plus
// anciennes du même bloc.

import { useState } from "react";
import { ChevronDown, ChevronRight, MessageSquareText } from "lucide-react";
import type { ChangeReason } from "../api";
import { t } from "../i18n";
import { renderMarkdown } from "../markdown";
import { onMarkdownClick } from "../markdownLinks";

type Place = NonNullable<ChangeReason["place"]>;

export function ChangesWhy({ reasons, onShow }: { reasons: ChangeReason[]; onShow: (place: Place) => void }) {
  const [open, setOpen] = useState(false);
  const [older, setOlder] = useState(false);
  const shown = older ? reasons : reasons.slice(0, 1);
  const more = reasons.length - 1;
  return (
    <>
      <button className="link-btn changes-why-toggle" onClick={() => setOpen(!open)} aria-expanded={open} title={t("changes.why.title")}>
        {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />} {t("changes.why")}
      </button>
      {open && (
        <div className="changes-why" onClick={onMarkdownClick}>
          {shown.map((r, i) => (
            <Reason key={i} reason={r} onShow={onShow} />
          ))}
          {more > 0 && (
            <button className="link-btn" onClick={() => setOlder(!older)} aria-expanded={older}>
              {older ? t("changes.why.hideOlder") : t("changes.why.older", { count: more })}
            </button>
          )}
        </div>
      )}
    </>
  );
}

function Reason({ reason: { request, said, subagent, place }, onShow }: { reason: ChangeReason; onShow: (place: Place) => void }) {
  const markdown = (text: string) => <div className="review-msg-text markdown" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
  return (
    <div className="changes-why-reason">
      {request && (
        <div className={"review-msg " + (request.handoff ? "author" : "user")}>
          <span className="review-msg-who">{t(request.handoff ? "changes.why.handoff" : "changes.why.request")}</span>
          {request.handoff ? markdown(request.text) : <div className="review-msg-text changes-why-request">{request.text}</div>}
        </div>
      )}
      {said && (
        <div className="review-msg author">
          <span className="review-msg-who">{t(subagent ? "changes.why.subagent" : "changes.why.said")}</span>
          {markdown(said)}
        </div>
      )}
      {place && (
        <button className="link-btn changes-why-show" onClick={() => onShow(place)}>
          <MessageSquareText size={12} /> {t("changes.why.show")}
        </button>
      )}
    </div>
  );
}

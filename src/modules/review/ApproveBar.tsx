// « Approuver » dans la fenêtre de diff (spec, « Approuver ») : commit et push (git) ou submit
// (p4) faits par le logiciel, jamais par l'agent (ADR 0005). Grisé tant que l'auteur travaille ;
// un avertissement (et une confirmation) s'il reste des fils non résolus. En cas d'erreur, la
// sortie brute est affichée et « Demander à l'auteur » la lui envoie.

import { useEffect, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { CheckCircle2, Loader2, Send, TriangleAlert } from "lucide-react";
import { getActivity, isAgentBusy, subscribeActivity } from "../../activity";
import { api, errorMessage, type Review } from "../../api";
import { t } from "../../i18n";
import { enqueueAuthor, useAuthorQueue } from "./turns";

/** Évènement : review approuvée (charge utile : auteur et reviewer), voir App.tsx. */
export const EVT_REVIEW_APPROVED = "review-approved";

function useAuthorBusy(authorId: string): boolean {
  const [busy, setBusy] = useState(isAgentBusy(getActivity(authorId)));
  useEffect(() => subscribeActivity(authorId, (a) => setBusy(isAgentBusy(a))), [authorId]);
  return busy;
}

export function ApproveBar({ review, message, onBeforeApprove }: { review: Review; message: string; onBeforeApprove: () => void }) {
  const { authorId, cwd } = review;
  const authorBusy = useAuthorBusy(authorId);
  const queue = useAuthorQueue(authorId);
  const queueBusy = queue.current !== null || queue.waiting.length > 0;
  const [approving, setApproving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [output, setOutput] = useState<string | null>(null);
  const unresolved = review.threads.filter((th) => th.status === "open").length;
  // Tous les fils résolus pendant la confirmation : plus rien à confirmer.
  useEffect(() => {
    if (unresolved === 0) setConfirming(false);
  }, [unresolved]);

  if (review.phase === "approved") {
    return (
      <div className="review-approve done">
        <CheckCircle2 size={16} className="review-status added" />
        <span className="review-approve-text">{t(review.change !== null ? "review.approve.submitted" : "review.approve.pushed")}</span>
        {output && <pre className="review-approve-output">{output}</pre>}
        <button className="btn small" onClick={() => void getCurrentWindow().close()}>
          {t("common.close")}
        </button>
      </div>
    );
  }

  const reason =
    review.phase !== "diff"
      ? t("review.approve.loopRunning")
      : authorBusy || queueBusy
        ? t("review.approve.authorBusy")
        : review.ticketOnly
          ? t("review.approve.ticketOnly")
          : null;

  const approve = async () => {
    if (unresolved > 0 && !confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    setApproving(true);
    setFailure(null);
    onBeforeApprove();
    try {
      const res = await api.reviewApprove(authorId, message);
      setOutput(res.output || null);
      void emit(EVT_REVIEW_APPROVED, { authorId, reviewerId: review.reviewerId });
    } catch (e) {
      setFailure(errorMessage(e));
    } finally {
      setApproving(false);
    }
  };

  const askAuthor = (out: string) => {
    void enqueueAuthor(authorId, cwd, {
      task: { kind: "pushError" },
      prompt: () => api.reviewPushErrorPrompt(authorId, out),
      // La réponse se lit dans la conversation de l'auteur.
      record: async () => true,
    });
  };

  return (
    <div className="review-approve">
      {failure && (
        <div className="review-approve-error">
          <TriangleAlert size={14} />
          <pre className="review-approve-output">{failure}</pre>
          <button className="btn small" onClick={() => askAuthor(failure)} disabled={queueBusy}>
            <Send size={12} /> {t("review.approve.askAuthor")}
          </button>
        </div>
      )}
      <div className="review-approve-row">
        {reason && <span className="review-approve-text muted">{reason}</span>}
        {!reason && unresolved > 0 && (
          <span className="review-approve-text warn">
            <TriangleAlert size={13} /> {t(confirming ? "review.approve.confirmUnresolved" : "review.approve.unresolved", { count: unresolved })}
          </span>
        )}
        <span className="review-header-spacer" />
        {confirming && (
          <button className="btn small ghost" onClick={() => setConfirming(false)}>
            {t("common.cancel")}
          </button>
        )}
        <button className="btn primary" disabled={!!reason || approving} onClick={approve} title={t(review.change !== null ? "review.approve.titleP4" : "review.approve.titleGit")}>
          {approving ? <Loader2 size={14} className="spin" /> : <CheckCircle2 size={14} />}{" "}
          {t(confirming ? "review.approve.anyway" : "review.approve.button")}
        </button>
      </div>
    </div>
  );
}

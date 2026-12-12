// Bandeau Review dans l'onglet d'une conversation :
// - chez l'auteur, pendant la boucle automatique : où en est la boucle, « Interrompre », et
//   l'avertissement quand le reviewer ou l'auteur attend une permission (l'app n'y répond
//   jamais, ADR 0004) ;
// - chez l'auteur, après la boucle : la review attend ta relecture (« Ouvrir la review ») ;
// - chez le reviewer : lien vers l'auteur.
// Chez l'auteur, le bandeau affiche aussi le coût de la review (jetons depuis `/pair-review`).
// Reviewer spécialisé (`/pair-review <nom>`) : son nom est affiché chez l'auteur et chez le reviewer.

import { ArrowLeft, ArrowRight, FileDiff, Loader2, ShieldAlert, Square, X } from "lucide-react";
import { useActivities, isAwaitingPermission } from "../../activity";
import { api, type ReviewStopReason } from "../../api";
import { t, type MessageKey } from "../../i18n";
import { ReviewCostLabel } from "./ReviewCost";
import { interruptReview, reviewOfAuthor, reviewOfReviewer, useReviewRun, useReviews, type LoopStep } from "./loop";

/** Texte du bandeau après la boucle, selon la raison de l'arrêt. */
const STOPPED: Record<ReviewStopReason, MessageKey> = {
  approved: "review.banner.stoppedApproved",
  maxIterations: "review.banner.stoppedMax",
  interrupted: "review.banner.stoppedInterrupted",
  invalidVerdict: "review.banner.stoppedInvalid",
  reviewerStart: "review.banner.stoppedReviewerStart",
  authorTurn: "review.banner.stoppedAuthorTurn",
  failed: "review.banner.stoppedFailed",
};

/** Texte du bandeau pendant la boucle, selon l'étape. */
const STEP: Record<LoopStep, MessageKey> = {
  checking: "review.banner.checking",
  reviewer: "review.banner.reviewerTurn",
  author: "review.banner.authorTurn",
};

/** Reviewer spécialisé de la review (`/pair-review <nom>`) ; rien pour le pitch de base. */
function AgentLabel({ agent }: { agent?: string | null }) {
  return agent ? <span className="review-banner-agent">{t("review.banner.agent", { name: agent })}</span> : null;
}

interface Props {
  sessionId: string;
  onOpenConversation?: (sessionId: string) => void;
  /** Ouvre la fenêtre de diff de la review de cet auteur. */
  onOpenReview?: (authorId: string) => void;
  /** Ouvre la conversation du reviewer (même avant que son fichier existe). */
  onOpenReviewer?: (reviewerId: string, cwd: string) => void;
}

export function ReviewBanner({ sessionId, onOpenConversation, onOpenReview, onOpenReviewer }: Props) {
  const reviews = useReviews();
  const run = useReviewRun(sessionId);
  const activities = useActivities();
  const asAuthor = reviewOfAuthor(reviews, sessionId);
  const asReviewer = reviewOfReviewer(reviews, sessionId);

  if (run && asAuthor) {
    const waiting = isAwaitingPermission(activities.get(asAuthor.reviewerId))
      ? "reviewer"
      : isAwaitingPermission(activities.get(sessionId))
        ? "author"
        : null;
    const vars = { n: run.iteration + 1, max: asAuthor.maxIterations };
    return (
      <div className={"banner review-banner" + (waiting ? " warn" : "")} role="status">
        {waiting ? <ShieldAlert size={14} /> : <Loader2 size={14} className="spin" />}
        <span className="review-banner-text">
          {waiting === "reviewer"
            ? t("review.banner.waitingReviewer")
            : waiting === "author"
              ? t("review.banner.waitingAuthor")
              : run.interrupting
                ? t("review.banner.interrupting")
                : t(STEP[run.step], vars)}
        </span>
        <AgentLabel agent={asAuthor.agent} />
        <ReviewCostLabel review={asAuthor} />
        <button className="link-btn" onClick={() => onOpenReviewer?.(asAuthor.reviewerId, asAuthor.cwd)} title={t("review.banner.openReviewerTitle")}>
          {t("review.banner.openReviewer")} <ArrowRight size={12} />
        </button>
        <button className="btn small ghost" disabled={run.interrupting} onClick={() => interruptReview(sessionId)} title={t("review.banner.interruptTitle")}>
          <Square size={12} /> {t("review.banner.interrupt")}
        </button>
      </div>
    );
  }

  if (asAuthor?.phase === "diff") {
    const open = asAuthor.threads.filter((th) => th.status === "open" && !th.resolutionProposed).length;
    const remarks = asAuthor.threads.filter((th) => th.id.startsWith("r")).length;
    const turns = asAuthor.iteration;
    return (
      <div className="banner review-banner" role="status">
        <FileDiff size={14} />
        <span className="review-banner-text">
          {t(STOPPED[asAuthor.stopReason ?? "approved"], { open, remarks, turns })}
        </span>
        <AgentLabel agent={asAuthor.agent} />
        <ReviewCostLabel review={asAuthor} />
        <button className="link-btn" onClick={() => onOpenReviewer?.(asAuthor.reviewerId, asAuthor.cwd)} title={t("review.banner.openReviewerTitle")}>
          {t("review.banner.openReviewer")} <ArrowRight size={12} />
        </button>
        {onOpenReview && (
          <button className="btn small primary" onClick={() => onOpenReview(sessionId)}>
            {t("review.banner.openReview")}
          </button>
        )}
        <button className="btn small ghost" onClick={() => api.reviewCancel(sessionId).catch(() => {})} title={t("review.banner.cancelTitle")}>
          <X size={12} /> {t("review.banner.cancel")}
        </button>
      </div>
    );
  }

  if (asReviewer && (asReviewer.phase === "loop" || asReviewer.phase === "diff")) {
    return (
      <div className="banner review-banner review-banner-reviewer" role="note">
        <span className="review-banner-text">{t("review.banner.isReviewer")}</span>
        <AgentLabel agent={asReviewer.agent} />
        <button className="link-btn" onClick={() => onOpenConversation?.(asReviewer.authorId)}>
          <ArrowLeft size={12} /> {t("review.banner.openAuthor")}
        </button>
      </div>
    );
  }
  return null;
}

// Coût d'une review (bandeau et fenêtre de diff) : jetons consommés par le reviewer et par
// l'auteur depuis `/pair-review`, avec le nombre d'itérations. Calculé par le backend
// (`review_cost`, somme des `usage` des réponses écrites après le lancement) ; relu à chaque
// changement de la review, et régulièrement pendant la boucle.

import { useEffect, useState } from "react";
import { api, type Review, type ReviewCost as Cost } from "../../api";
import { formatTokens, tokensTitle } from "../../components/UsageView";
import { t } from "../../i18n";
import { totalOf } from "../../usage";

/** Relecture pendant la boucle : les réponses arrivent entre deux changements de la review. */
const POLL_MS = 15_000;

export function useReviewCost(review: Review | null): Cost | null {
  const [cost, setCost] = useState<Cost | null>(null);
  const authorId = review?.authorId;
  const looping = review?.phase === "loop";
  useEffect(() => {
    if (!authorId) return setCost(null);
    let alive = true;
    const load = () =>
      api.reviewCost(authorId).then(
        (c) => alive && setCost(c),
        () => {},
      );
    load();
    const timer = looping ? window.setInterval(load, POLL_MS) : undefined;
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [authorId, looping, review?.updatedAt]);
  return cost;
}

export function ReviewCostLabel({ review }: { review: Review }) {
  const cost = useReviewCost(review);
  if (!cost) return null;
  const title = [
    t("review.cost.title"),
    "",
    t("review.cost.reviewer"),
    tokensTitle(cost.reviewer),
    "",
    t("review.cost.author"),
    tokensTitle(cost.author),
  ].join("\n");
  return (
    <span className="review-cost" title={title}>
      {t("review.cost.summary", {
        reviewer: formatTokens(totalOf(cost.reviewer)),
        author: formatTokens(totalOf(cost.author)),
        n: cost.iterations,
      })}
    </span>
  );
}

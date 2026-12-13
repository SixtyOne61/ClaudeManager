// Coût d'une review (bandeau et fenêtre de diff) : jetons consommés par le reviewer et par
// l'auteur depuis `/pair-review`, avec le nombre d'itérations. Calculé par le backend
// (`review_cost`, somme des `usage` des réponses écrites après le lancement) ; relu à chaque
// changement de la review, et pendant la boucle à chaque écriture de l'une des deux conversations.

import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { api, type Review, type ReviewCost as Cost } from "../../api";
import { formatTokens, tokensTitle } from "../../format";
import { t } from "../../i18n";
import { totalOf } from "../../usage";

function useReviewCost(review: Review | null): Cost | null {
  const [cost, setCost] = useState<Cost | null>(null);
  const authorId = review?.authorId;
  const reviewerId = review?.reviewerId;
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
    // Les réponses arrivent entre deux changements de la review.
    const unlisten = looping
      ? listen<string>("conversation-changed", (e) => {
          if (e.payload === authorId || e.payload === reviewerId) load();
        })
      : null;
    return () => {
      alive = false;
      void unlisten?.then((u) => u());
    };
  }, [authorId, reviewerId, looping, review?.updatedAt]);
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

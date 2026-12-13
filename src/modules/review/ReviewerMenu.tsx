// Menu des reviewers au-dessus de la zone de saisie (module Review), même présentation et mêmes
// touches que le menu `/…` (SlashMenu) : il s'ouvre quand le texte avant le curseur est
// `/pair-review ` suivi d'un nom en cours de frappe, liste « Par défaut » puis les reviewers
// spécialisés (agents de Claude Code, voir .scratch/reviewers-specialises/spec.md), filtrés
// pendant la frappe, et finit par « Gérer les reviewers… » (onglet Review des réglages).
// Choisir un reviewer complète `/pair-review <nom> ` sans rien envoyer.

import type { RefObject } from "react";
import type { ReviewerAgent } from "../../api";
import { CompletionList, useCompletionMenu } from "../../components/CompletionMenu";
import { t } from "../../i18n";
import { applyReviewerPick, cachedReviewerAgents, loadReviewerAgents, reviewerMenuItems, reviewerQuery, type ReviewerMenuItem } from "./command";

interface Options {
  text: string;
  setText: (t: string) => void;
  cwd: string | null;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** Module Review activé : ouvre l'onglet Review des réglages (`create` : « Créer un
   *  reviewer… », formulaire de création ouvert). Absent : pas de menu. */
  onManage?: (create: boolean) => void;
  /** « Par défaut » choisi : le texte redevient `/pair-review`, que le menu `/` ne doit pas rouvrir. */
  onPickDefault?: () => void;
}

/** Saisie qui ne correspond à aucun reviewer : Entrée envoie (le lancement dira les noms possibles). */
const noMatch = (items: ReviewerMenuItem[], query: string) => !!query && !items.some((i) => i.kind === "agent");

function itemKey(item: ReviewerMenuItem): string {
  return item.kind === "agent" ? "agent:" + item.agent.location + ":" + item.agent.name : item.kind;
}

export function useReviewerMenu({ text, setText, cwd, inputRef, onManage, onPickDefault }: Options) {
  const m = useCompletionMenu({
    text,
    setText,
    inputRef,
    detect: (text, caret) => (onManage ? reviewerQuery(text, caret) : null),
    source: {
      key: cwd ?? "",
      empty: [] as ReviewerAgent[],
      cached: () => cachedReviewerAgents(cwd),
      load: () => loadReviewerAgents(cwd),
    },
    rank: reviewerMenuItems,
    apply: (item, text, caret) => {
      if (item.kind === "manage") {
        m.dismiss();
        onManage?.(item.create);
        return null;
      }
      if (item.kind === "default") onPickDefault?.();
      return applyReviewerPick(text, caret, item.kind === "agent" ? item.agent.name : null);
    },
    // Rien ne correspond : Entrée envoie (Tab reste possible pour « Gérer les reviewers… »).
    enterPasses: noMatch,
  });

  const menu = m.open ? (
    <CompletionList
      items={m.items}
      selected={m.selected}
      onHover={m.setSelected}
      onPick={m.pick}
      ariaLabel={t("review.menu.ariaLabel")}
      itemKey={itemKey}
      itemClass={(item) => (item.kind === "manage" ? " reviewer-manage" : "")}
      empty={noMatch(m.items, m.query) && (m.loading ? t("review.menu.loading") : t("review.menu.noMatch"))}
      help={t("slash.menu.help")}
      renderItem={(item) => <ItemContent item={item} />}
    />
  ) : null;

  return { open: m.open, onKeyDown: m.onKeyDown, onSelect: m.onSelect, menu };
}

function ItemContent({ item }: { item: ReviewerMenuItem }) {
  switch (item.kind) {
    case "default":
      return (
        <>
          <span className="slash-name">{t("review.menu.default")}</span>
          <span className="slash-desc">{t("review.menu.defaultDescription")}</span>
        </>
      );
    case "manage":
      return <span className="slash-name">{item.create ? t("review.menu.create") : t("review.menu.manage")}</span>;
    case "agent": {
      const a = item.agent;
      return (
        <>
          <span className="slash-name">
            {a.name}
            {a.model && <span className="slash-hint"> · {a.model}</span>}
          </span>
          <span className="slash-desc" title={a.description}>
            {a.description}
          </span>
          <span className={"slash-source " + (a.location === "project" ? "project" : "user")}>
            {a.location === "project" ? t("review.menu.project") : t("review.menu.personal")}
          </span>
        </>
      );
    }
  }
}

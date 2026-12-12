// Menu des reviewers au-dessus de la zone de saisie (module Review), même présentation et mêmes
// touches que le menu `/…` (SlashMenu) : il s'ouvre quand le texte avant le curseur est
// `/pair-review ` suivi d'un nom en cours de frappe, liste « Par défaut » puis les reviewers
// spécialisés (agents de Claude Code, voir .scratch/reviewers-specialises/spec.md), filtrés
// pendant la frappe, et finit par « Gérer les reviewers… » (onglet Review des réglages).
// Choisir un reviewer complète `/pair-review <nom> ` sans rien envoyer.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react";
import type { ReviewerAgent } from "../../api";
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

/**
 * État du menu pour une zone de saisie. `onKeyDown` est à appeler en premier dans le
 * gestionnaire de touches de la zone (true : touche consommée) ; `onSelect` suit le curseur.
 */
export function useReviewerMenu({ text, setText, cwd, inputRef, onManage, onPickDefault }: Options) {
  const [caret, setCaret] = useState<number | null>(text.length);
  const query = caret === null || !onManage ? null : reviewerQuery(text, Math.min(caret, text.length));
  const [dismissed, setDismissed] = useState(false);
  const [agents, setAgents] = useState<ReviewerAgent[]>(() => cachedReviewerAgents(cwd) ?? []);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(0);
  const open = query !== null && !dismissed;

  // Échap ferme le menu jusqu'à ce que la saisie ne soit plus `/pair-review …`.
  useEffect(() => {
    if (query === null) setDismissed(false);
  }, [query]);

  // À chaque ouverture : liste en cache affichée tout de suite, puis relue (agents ajoutés…).
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const cached = cachedReviewerAgents(cwd);
    if (cached) setAgents(cached);
    setLoading(!cached);
    loadReviewerAgents(cwd)
      .then((list) => alive && setAgents(list))
      .catch(() => {
        /* backend indisponible : on garde la liste connue */
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [open, cwd]);

  const items = useMemo(() => (open ? reviewerMenuItems(agents, query ?? "") : []), [open, agents, query]);
  /** Saisie qui ne correspond à aucun reviewer : Entrée envoie (le lancement dira les noms possibles). */
  const noMatch = !!query && !items.some((i) => i.kind === "agent");

  useEffect(() => setSelected(0), [query]);

  const onSelect = (e: SyntheticEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : null);
  };

  const pick = (item: ReviewerMenuItem) => {
    if (item.kind === "manage") {
      setDismissed(true);
      onManage?.(item.create);
      return;
    }
    const at = Math.min(caret ?? text.length, text.length);
    const next = applyReviewerPick(text, at, item.kind === "agent" ? item.agent.name : null);
    if (item.kind === "default") onPickDefault?.();
    setText(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => inputRef.current?.setSelectionRange(next.caret, next.caret));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open) return false;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setDismissed(true);
      return true;
    }
    if (items.length === 0) return false;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setSelected((s) => (s + 1) % items.length);
        return true;
      case "ArrowUp":
        e.preventDefault();
        setSelected((s) => (s - 1 + items.length) % items.length);
        return true;
      case "Tab":
        e.preventDefault();
        pick(items[Math.min(selected, items.length - 1)]);
        return true;
      case "Enter":
        if (e.shiftKey || e.nativeEvent.isComposing) return false;
        // Rien ne correspond : Entrée envoie (Tab reste possible pour « Gérer les reviewers… »).
        if (noMatch) return false;
        e.preventDefault();
        pick(items[Math.min(selected, items.length - 1)]);
        return true;
      default:
        return false;
    }
  };

  const menu = open ? (
    <ReviewerMenu
      items={items}
      selected={Math.min(selected, Math.max(0, items.length - 1))}
      loading={loading}
      noMatch={noMatch}
      onHover={setSelected}
      onPick={pick}
    />
  ) : null;

  return { open, onKeyDown, onSelect, menu };
}

interface MenuProps {
  items: ReviewerMenuItem[];
  selected: number;
  loading: boolean;
  noMatch: boolean;
  onHover: (i: number) => void;
  onPick: (item: ReviewerMenuItem) => void;
}

function itemKey(item: ReviewerMenuItem): string {
  return item.kind === "agent" ? "agent:" + item.agent.location + ":" + item.agent.name : item.kind;
}

function ReviewerMenu({ items, selected, loading, noMatch, onHover, onPick }: MenuProps) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected, items]);

  return (
    <div className="slash-menu">
      <div className="slash-list" role="listbox" aria-label={t("review.menu.ariaLabel")} ref={listRef}>
        {noMatch && <div className="slash-empty">{loading ? t("review.menu.loading") : t("review.menu.noMatch")}</div>}
        {items.map((item, i) => (
          <div
            key={itemKey(item)}
            data-index={i}
            role="option"
            aria-selected={i === selected}
            className={"slash-item" + (item.kind === "manage" ? " reviewer-manage" : "") + (i === selected ? " selected" : "")}
            onMouseEnter={() => onHover(i)}
            // mousedown : la zone de saisie garde la mise au point.
            onMouseDown={(ev) => {
              ev.preventDefault();
              onPick(item);
            }}
          >
            <ItemContent item={item} />
          </div>
        ))}
      </div>
      <div className="slash-help">{t("slash.menu.help")}</div>
    </div>
  );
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

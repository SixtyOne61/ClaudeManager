// Mécanique commune des menus de complétion au-dessus de la zone de saisie (`/…`, `@…`,
// reviewers) : suivi du curseur, Échap qui ferme jusqu'à la fin de la saisie en cours, liste en
// cache affichée tout de suite puis relue, navigation ↑ ↓, Tab ou Entrée pour choisir, à la
// souris aussi. Chaque menu ne fournit que sa détection, sa source, son classement, son choix et
// le rendu d'une ligne.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject, type SyntheticEvent } from "react";

export interface Completion {
  text: string;
  caret: number;
}

interface Options<L, I> {
  text: string;
  setText: (t: string) => void;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** Saisie en cours avant le curseur, null : pas de menu. */
  detect: (text: string, caret: number) => string | null;
  /** Source : `key` change quand la liste à relire change (dossier, session…). */
  source: { key: string; empty: L; cached: () => L | undefined; load: () => Promise<L> };
  /** Classement des entrées : fonction stable (module ou useCallback), relue quand elle change. */
  rank: (list: L, query: string) => I[];
  /** Texte après le choix, null : texte inchangé. */
  apply: (item: I, text: string, caret: number) => Completion | null;
  /** Entrée laissée à la zone de saisie (envoi) plutôt que de choisir. */
  enterPasses?: (items: I[], query: string) => boolean;
}

/**
 * État d'un menu pour une zone de saisie. `onKeyDown` est à appeler en premier dans le
 * gestionnaire de touches de la zone (true : touche consommée) ; `onSelect` suit le curseur.
 */
export function useCompletionMenu<L, I>({ text, setText, inputRef, detect, source, rank, apply, enterPasses }: Options<L, I>) {
  /** Position du curseur (null : sélection d'un bloc de texte, menu fermé). */
  const [caret, setCaret] = useState<number | null>(text.length);
  const at = Math.min(caret ?? text.length, text.length);
  const query = caret === null ? null : detect(text, at);
  const [dismissed, setDismissed] = useState(false);
  const [list, setList] = useState<L>(() => source.cached() ?? source.empty);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(0);
  const open = query !== null && !dismissed;

  useEffect(() => {
    if (query === null) setDismissed(false);
  }, [query]);

  const sourceRef = useRef(source);
  sourceRef.current = source;
  useEffect(() => {
    if (!open) return;
    const { cached: readCache, load, empty } = sourceRef.current;
    let alive = true;
    const cached = readCache();
    setList(cached ?? empty);
    setLoading(!cached);
    load()
      .then((l) => alive && setList(l))
      .catch(() => {
        /* backend indisponible : liste connue gardée */
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [open, source.key]);

  const items = useMemo(() => (open ? rank(list, query ?? "") : []), [open, list, query, rank]);

  useEffect(() => setSelected(0), [query]);

  const onSelect = (e: SyntheticEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : null);
  };

  const dismiss = () => setDismissed(true);

  const pick = (item: I) => {
    const next = apply(item, text, at);
    if (!next) return;
    setText(next.text);
    setCaret(next.caret);
    requestAnimationFrame(() => inputRef.current?.setSelectionRange(next.caret, next.caret));
  };

  const current = Math.min(selected, Math.max(0, items.length - 1));

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): boolean => {
    if (!open) return false;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      dismiss();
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
      case "Enter":
      case "Tab":
        if (e.key === "Enter" && (e.shiftKey || e.nativeEvent.isComposing || enterPasses?.(items, query ?? ""))) return false;
        e.preventDefault();
        pick(items[current]);
        return true;
      default:
        return false;
    }
  };

  return { open, query: query ?? "", list, items, selected: current, loading, onKeyDown, onSelect, dismiss, setSelected, pick };
}

interface ListProps<I> {
  items: I[];
  selected: number;
  onHover: (i: number) => void;
  onPick: (item: I) => void;
  ariaLabel: string;
  itemKey: (item: I) => string;
  itemClass?: (item: I) => string;
  renderItem: (item: I) => ReactNode;
  /** Ligne affichée avant les entrées (aucun résultat, chargement…). */
  empty?: ReactNode;
  help: ReactNode;
}

export function CompletionList<I>({ items, selected, onHover, onPick, ariaLabel, itemKey, itemClass, renderItem, empty, help }: ListProps<I>) {
  const listRef = useRef<HTMLDivElement>(null);

  // Garde l'entrée sélectionnée visible pendant la navigation au clavier.
  useLayoutEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected, items]);

  return (
    <div className="slash-menu">
      <div className="slash-list" role="listbox" aria-label={ariaLabel} ref={listRef}>
        {empty != null && empty !== false && <div className="slash-empty">{empty}</div>}
        {items.map((item, i) => (
          <div
            key={itemKey(item)}
            data-index={i}
            role="option"
            aria-selected={i === selected}
            className={"slash-item" + (itemClass ? itemClass(item) : "") + (i === selected ? " selected" : "")}
            onMouseEnter={() => onHover(i)}
            // mousedown : la zone de saisie garde la mise au point.
            onMouseDown={(ev) => {
              ev.preventDefault();
              onPick(item);
            }}
          >
            {renderItem(item)}
          </div>
        ))}
      </div>
      <div className="slash-help">{help}</div>
    </div>
  );
}

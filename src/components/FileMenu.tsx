// Menu `@…` au-dessus de la zone de saisie, même présentation que le menu `/…` (SlashMenu) :
// il s'ouvre quand le mot avant le curseur commence par `@`, liste les fichiers du dossier de la
// conversation filtrés en flou pendant la frappe, se parcourt au clavier (↑ ↓, Tab ou Entrée
// pour insérer, Échap pour fermer) ou à la souris. Le choix remplace `@requête` par
// `@chemin/relatif ` et n'envoie rien.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react";
import { applyFilePick, cachedFiles, loadFiles, mentionQuery, rankFiles, toFileEntries, type FileEntry, type FileList } from "../fileMentions";
import { t } from "../i18n";

/** Résultats affichés au plus (le filtrage porte sur toute la liste). */
const MAX_SHOWN = 50;

interface Options {
  text: string;
  setText: (t: string) => void;
  /** Dossier de la conversation (null : pas de menu). */
  cwd: string | null;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}

/**
 * État du menu pour une zone de saisie. `onKeyDown` est à appeler en premier dans le
 * gestionnaire de touches de la zone (true : touche consommée) ; `onSelect` suit le curseur.
 */
export function useFileMenu({ text, setText, cwd, inputRef }: Options) {
  const [caret, setCaret] = useState<number | null>(text.length);
  const mention = caret === null || !cwd ? null : mentionQuery(text, Math.min(caret, text.length));
  const query = mention?.query ?? null;
  const [dismissed, setDismissed] = useState(false);
  const [list, setList] = useState<FileList | null>(() => (cwd ? cachedFiles(cwd) ?? null : null));
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState(0);
  const open = mention !== null && !dismissed;

  // Échap ferme le menu jusqu'à la fin de la mention en cours.
  useEffect(() => {
    if (query === null) setDismissed(false);
  }, [query]);

  // À chaque ouverture : liste connue affichée tout de suite, puis relue.
  useEffect(() => {
    if (!open || !cwd) return;
    let alive = true;
    const cached = cachedFiles(cwd);
    setList(cached ?? null);
    setLoading(!cached);
    loadFiles(cwd)
      .then((l) => alive && setList(l))
      .catch(() => {
        /* dossier disparu ou backend indisponible : liste connue gardée */
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [open, cwd]);

  const entries = useMemo(() => toFileEntries(list?.files ?? []), [list]);
  const matches = useMemo(() => (open ? rankFiles(entries, query ?? "", MAX_SHOWN) : []), [open, entries, query]);

  useEffect(() => setSelected(0), [query]);

  const onSelect = (e: SyntheticEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    setCaret(el.selectionStart === el.selectionEnd ? el.selectionStart : null);
  };

  const pick = (f: FileEntry) => {
    if (!mention) return;
    const at = Math.min(caret ?? text.length, text.length);
    const next = applyFilePick(text, mention.start, at, f.path);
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
    if (matches.length === 0) return false;
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        setSelected((s) => (s + 1) % matches.length);
        return true;
      case "ArrowUp":
        e.preventDefault();
        setSelected((s) => (s - 1 + matches.length) % matches.length);
        return true;
      case "Tab":
        e.preventDefault();
        pick(matches[Math.min(selected, matches.length - 1)]);
        return true;
      case "Enter":
        if (e.shiftKey || e.nativeEvent.isComposing) return false;
        e.preventDefault();
        pick(matches[Math.min(selected, matches.length - 1)]);
        return true;
      default:
        return false;
    }
  };

  const menu = open ? (
    <FileMenu
      matches={matches}
      selected={Math.min(selected, Math.max(0, matches.length - 1))}
      loading={loading}
      truncated={!!list?.truncated}
      onHover={setSelected}
      onPick={pick}
    />
  ) : null;

  return { open, onKeyDown, onSelect, menu };
}

interface MenuProps {
  matches: FileEntry[];
  selected: number;
  loading: boolean;
  truncated: boolean;
  onHover: (i: number) => void;
  onPick: (f: FileEntry) => void;
}

function FileMenu({ matches, selected, loading, truncated, onHover, onPick }: MenuProps) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected, matches]);

  return (
    <div className="slash-menu">
      <div className="slash-list" role="listbox" aria-label={t("slash.files.ariaLabel")} ref={listRef}>
        {matches.length === 0 ? (
          <div className="slash-empty">{loading ? t("slash.files.loading") : t("slash.files.noMatch")}</div>
        ) : (
          matches.map((f, i) => {
            const dir = f.path.length > f.label.length ? f.path.slice(0, f.path.length - f.label.length) : "";
            return (
              <div
                key={f.path}
                data-index={i}
                role="option"
                aria-selected={i === selected}
                className={"slash-item" + (i === selected ? " selected" : "")}
                onMouseEnter={() => onHover(i)}
                // mousedown : la zone de saisie garde la mise au point.
                onMouseDown={(ev) => {
                  ev.preventDefault();
                  onPick(f);
                }}
              >
                <span className="slash-name" title={f.path}>
                  {f.label}
                </span>
                <span className="slash-desc" title={f.path}>
                  {dir}
                </span>
              </div>
            );
          })
        )}
      </div>
      <div className="slash-help">
        {t("slash.files.help")}
        {truncated && " · " + t("slash.files.truncated")}
      </div>
    </div>
  );
}

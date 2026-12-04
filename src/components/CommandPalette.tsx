// Palette de commandes (Ctrl+K, ⌘K sur Mac) : champ de recherche floue au centre de l'écran,
// résultats parcourus au clavier (↑ ↓, Entrée pour lancer, Échap pour fermer) ou à la souris.
// La liste des commandes est construite par App.tsx avec ses propres actions ; la recherche
// reste ici (taper ne redessine que la palette). Classement : src/palette.ts.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { FolderOpen, MessageSquare, Zap } from "lucide-react";
import { rankCommands, type Command } from "../palette";
import { t } from "../i18n";

/** Au-delà, la liste est coupée (affiner la recherche fait apparaître les autres). */
const MAX_SHOWN = 60;

const ICONS = { conversation: MessageSquare, project: FolderOpen, action: Zap };

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const matches = useMemo(() => rankCommands(commands, query, MAX_SHOWN), [commands, query]);

  // La sélection revient en tête quand la recherche change.
  useEffect(() => setSelected(0), [query]);
  // Le focus revient à la fermeture là où il était (zone de saisie…), sauf si une vue ouverte
  // par la commande le prend ensuite.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();
    return () => previous?.focus();
  }, []);

  // L'élément sélectionné reste visible.
  useLayoutEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const run = (c: Command | undefined) => {
    if (!c) return;
    onClose();
    c.run();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const n = matches.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (n) setSelected((i) => (i + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(matches[selected]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return createPortal(
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label={t("app.palette.title")}>
        <input
          ref={inputRef}
          className="palette-input"
          value={query}
          placeholder={t("app.palette.placeholder")}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => inputRef.current?.focus()}
          spellCheck={false}
          role="combobox"
          aria-expanded
          aria-controls="palette-list"
          aria-activedescendant={matches.length ? `palette-item-${selected}` : undefined}
        />
        <div className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {matches.length === 0 && <div className="palette-empty">{t("app.palette.empty")}</div>}
          {matches.map((c, i) => {
            const Icon = ICONS[c.kind];
            return (
              <div
                key={c.id}
                id={`palette-item-${i}`}
                data-index={i}
                role="option"
                aria-selected={i === selected}
                className={"palette-item" + (i === selected ? " selected" : "")}
                onMouseMove={() => i !== selected && setSelected(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => run(c)}
              >
                <Icon size={14} className="palette-icon" />
                <span className="palette-label">{c.label}</span>
                {c.badge && <span className="palette-badge">{c.badge}</span>}
                {c.hint && <span className="palette-hint">{c.hint}</span>}
              </div>
            );
          })}
        </div>
        <div className="palette-help">{t("app.palette.help")}</div>
      </div>
    </div>,
    document.body,
  );
}

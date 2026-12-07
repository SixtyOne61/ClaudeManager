// Menu « ⋯ » de l'en-tête d'un projet : réglages rares (couleur, catégorie) et actions peu fréquentes
// ou destructives (retirer, archiver), pour garder la ligne d'actions aux seules actions courantes.

import { useEffect, useRef, useState } from "react";
import { Archive, Check, ClipboardList, Ellipsis, X } from "lucide-react";
import type { Config } from "../api";
import { t } from "../i18n";
import { ColorChoices } from "./ColorPicker";

interface Props {
  config: Config;
  color: string | null | undefined;
  categoryId: string;
  /** Projet sans conversation : il peut être retiré de la liste. */
  canForget: boolean;
  onColor: (color: string | null) => void;
  onMove: (categoryId: string | null) => void;
  onArchive: () => void;
  onForget: () => void;
  /** Ouvre la vue Chantier (module actif et projet avec un chantier). */
  onBoard?: () => void;
}

export function ProjectMenu(props: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Fermeture au clic à l'extérieur ou sur Échap (comme le sélecteur de couleur).
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const pick = (run: () => void) => {
    setOpen(false);
    run();
  };

  return (
    <div className="color-picker project-menu" ref={ref}>
      <button className="icon-btn" title={t("project.header.more")} onClick={() => setOpen((o) => !o)}>
        <Ellipsis size={16} />
      </button>
      {open && (
        <div className="popover menu">
          <div className="menu-label">{t("common.color")}</div>
          <div className="menu-block">
            <ColorChoices value={props.color} onChange={props.onColor} />
          </div>
          <div className="menu-separator" />
          <div className="menu-label">{t("project.header.category")}</div>
          <div className="menu-scroll">
            <button className="menu-item" onClick={() => pick(() => props.onMove(null))}>
              <span className="menu-check">{props.categoryId === "" && <Check size={13} />}</span>
              {t("sidebar.projects.uncategorized")}
            </button>
            {props.config.categories.map((c) => (
              <button key={c.id} className="menu-item" onClick={() => pick(() => props.onMove(c.id))}>
                <span className="menu-check">{props.categoryId === c.id && <Check size={13} />}</span>
                {c.name}
              </button>
            ))}
          </div>
          <div className="menu-separator" />
          {props.onBoard && (
            <>
              <button className="menu-item" title={t("chantier.entry.openHint")} onClick={() => pick(props.onBoard!)}>
                <ClipboardList size={13} /> {t("chantier.entry.open")}
              </button>
              <div className="menu-separator" />
            </>
          )}
          {props.canForget && (
            <button className="menu-item" title={t("project.header.forgetHint")} onClick={() => pick(props.onForget)}>
              <X size={13} /> {t("project.header.forget")}
            </button>
          )}
          <button className="menu-item danger" title={t("project.header.archiveHint")} onClick={() => pick(props.onArchive)}>
            <Archive size={13} /> {t("project.header.archive")}
          </button>
        </div>
      )}
    </div>
  );
}

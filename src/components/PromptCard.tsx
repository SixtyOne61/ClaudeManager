// Coquille des cartes qui remplacent la zone de saisie pendant une demande de Claude Code
// (PermissionCard, QuestionCard) : en-tête, Échap pour refuser, pied avec l'état et
// « Ouvrir le terminal ». Focus possible (clic dans la carte) pour les raccourcis, jamais
// donné d'office.

import type { KeyboardEvent, ReactNode } from "react";
import { Loader2, SquareTerminal } from "lucide-react";
import { t } from "../i18n";

interface Props {
  className: string;
  role: "dialog" | "alertdialog";
  label: string;
  icon: ReactNode;
  /** À droite du libellé de l'en-tête. */
  tool?: ReactNode;
  /** Carte grisée : Échap ne fait rien. */
  disabled: boolean;
  /** Échap dans la carte : refus, comme au clavier. */
  onCancel: () => void;
  /** Autres touches. */
  onKey?: (e: KeyboardEvent) => void;
  /** État affiché dans le pied, avec un indicateur d'attente. */
  status: string | null;
  onOpenTerminal: () => void;
  /** Boutons du pied après « Ouvrir le terminal ». */
  actions?: ReactNode;
  children: ReactNode;
}

export function PromptCard({ className, role, label, icon, tool, disabled, onCancel, onKey, status, onOpenTerminal, actions, children }: Props) {
  return (
    <div
      className={className}
      role={role}
      aria-label={label}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) {
          if (disabled) return;
          e.preventDefault();
          onCancel();
        } else onKey?.(e);
      }}
    >
      <div className="permission-head">
        {icon}
        <span className="permission-label">{label}</span>
        {tool && <span className="permission-tool">{tool}</span>}
      </div>
      {children}
      <div className="permission-foot">
        {status && (
          <span className="permission-status">
            <Loader2 size={13} className="spin" /> {status}
          </span>
        )}
        <button className="btn small ghost" onClick={onOpenTerminal} title={t("conversation.permission.openTerminalTitle")}>
          <SquareTerminal size={13} /> {t("conversation.permission.openTerminal")}
        </button>
        {actions}
      </div>
    </div>
  );
}

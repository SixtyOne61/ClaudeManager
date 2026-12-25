// Bandeau 💡 « J'ai trouvé 3 vérifications… » : liste détectée dans un projet sans réglage (voir
// src-tauri/src/checks/detect), une case par commande. « Activer » est la validation demandée
// par l'ADR 0013 : rien n'est lancé avant. « Ignorer » vaut pour le projet. Rien trouvé : le
// bandeau propose de demander à Claude.

import { useState } from "react";
import { X } from "lucide-react";
import type { ProjectCheck } from "../api";
import { checksProposal, RULE_CHECKS, SUGGESTION_RULES, suggestionsOf, useSuggestions, type Suggestion } from "../suggestions";
import { t } from "../i18n";

interface Props {
  sessionId: string;
  /** Commandes cochées (validées) et décochées, à enregistrer dans le réglage du projet. */
  onActivate: (projectKey: string, items: ProjectCheck[]) => void;
  onDismiss: (s: Suggestion) => void;
  /** Secours : fait chercher les commandes par Claude (demande confirmation). */
  onAsk: (projectKey: string) => void;
}

const idOf = (c: ProjectCheck) => `${c.dir}\n${c.command}`;

export function ChecksProposal({ sessionId, onActivate, onDismiss, onAsk }: Props) {
  const suggestion = suggestionsOf(useSuggestions(), sessionId).find((s) => s.rule === RULE_CHECKS);
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  if (!suggestion) return null;
  const { projectKey, items } = checksProposal(suggestion);
  const chosen = items.map((c) => ({ ...c, validated: !unticked.has(idOf(c)) }));
  const toggle = (id: string) =>
    setUnticked((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return (
    <div className="suggestion-banner checks-proposal" role="status">
      <span className="suggestion-banner-icon" aria-hidden>
        💡
      </span>
      <span className="suggestion-banner-text">{items.length > 0 ? t("suggestions.checks.text", { count: items.length }) : t("checks.ask.nothingDetected")}</span>
      {items.length === 0 ? (
        <button className="btn small primary" onClick={() => onAsk(projectKey)} title={t("checks.ask.hint")}>
          {t("checks.ask.button")}
        </button>
      ) : (
        <button className="btn small primary" disabled={!chosen.some((c) => c.validated)} onClick={() => onActivate(projectKey, chosen)} title={t("suggestions.checks.activateHint")}>
          {t("suggestions.checks.activate")}
        </button>
      )}
      <button className="btn small ghost" onClick={() => onDismiss(suggestion)} title={SUGGESTION_RULES[RULE_CHECKS].dismissHint}>
        <X size={12} /> {t("suggestions.banner.dismiss")}
      </button>
      <ul className="checks-proposal-list">
        {chosen.map((c) => (
          <li key={idOf(c)}>
            <label className="checkbox">
              <input type="checkbox" checked={c.validated} onChange={() => toggle(idOf(c))} />
              <code>{c.command}</code>
              {c.dir && <span className="checks-result-dir">{c.dir}</span>}
              <span className="checks-result-state">{t("suggestions.checks.patterns", { patterns: c.patterns.join(", ") })}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Onglet « Chantier » des réglages, visible quand le module est activé : modèle du premier
// message d'un ticket lancé depuis la vue Chantier (voir launch.ts), avec retour au modèle par
// défaut. Enregistré quand le champ perd le focus.

import { useEffect, useState } from "react";
import type { Config } from "../../api";
import { t } from "../../i18n";
import { DEFAULT_TEMPLATE, chantierTemplate, setChantierTemplate } from "./settings";

/** Variables affichées telles quelles dans l'aide. */
const VARS = { ticket: "{ticket}", spec: "{spec}", title: "{title}", lot: "{lot}" };

export function ChantierSettingsPanel(props: { config: Config; onChange: (change: (c: Config) => Config) => void }) {
  const { config, onChange } = props;
  const saved = chantierTemplate(config);
  const [template, setTemplate] = useState(saved);
  useEffect(() => setTemplate(saved), [saved]);
  return (
    <>
      <h3 className="settings-heading">{t("chantier.module.label")}</h3>
      <p className="settings-help">{t("chantier.settings.help", VARS)}</p>
      <textarea
        className="settings-textarea"
        rows={4}
        value={template}
        onChange={(e) => setTemplate(e.target.value)}
        onBlur={() => template !== saved && onChange((c) => setChantierTemplate(c, template))}
        aria-label={t("chantier.settings.templateLabel")}
      />
      <div className="settings-inline-actions">
        <button
          type="button"
          className="btn small ghost"
          disabled={template.trim() === DEFAULT_TEMPLATE}
          onClick={() => {
            setTemplate(DEFAULT_TEMPLATE);
            onChange((c) => setChantierTemplate(c, null));
          }}
        >
          {t("chantier.settings.resetDefault")}
        </button>
      </div>
    </>
  );
}

// Onglet « Chantier » des réglages, visible quand le module est activé : modèle du premier
// message d'un ticket lancé depuis la vue Chantier (voir launch.ts), avec retour au modèle par
// défaut, enregistré quand le champ perd le focus ; options par défaut d'une nouvelle file de
// tickets (voir queue.ts), dont la review avant le commit (reviewers personnels : les reviewers
// du projet se choisissent dans le bloc File), proposée seulement si le module Review est activé.

import { useEffect, useState } from "react";
import type { Config } from "../../api";
import { t } from "../../i18n";
import { reviewEnabled } from "../review/settings";
import { ReviewOption } from "./QueuePanel";
import { DEFAULT_TEMPLATE, chantierTemplate, queueDefaults, setChantierTemplate, setQueueDefaults } from "./settings";

/** Variables affichées telles quelles dans l'aide. */
const VARS = { ticket: "{ticket}", spec: "{spec}", title: "{title}", lot: "{lot}" };

export function ChantierSettingsPanel(props: { config: Config; onChange: (change: (c: Config) => Config) => void }) {
  const { config, onChange } = props;
  const saved = chantierTemplate(config);
  const [template, setTemplate] = useState(saved);
  const defaults = queueDefaults(config);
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
      <h3 className="settings-heading">{t("chantier.queue.title")}</h3>
      <p className="settings-help">{t("chantier.settings.queueHelp")}</p>
      <div className="settings-rule">
        <label className="checkbox">
          <input type="checkbox" checked={defaults.commit} onChange={(e) => onChange((c) => setQueueDefaults(c, { commit: e.target.checked }))} />
          {t("chantier.queue.option.commit")}
        </label>
      </div>
      <div className="settings-rule">
        <label className="checkbox">
          <input type="checkbox" checked={defaults.skipHuman} onChange={(e) => onChange((c) => setQueueDefaults(c, { skipHuman: e.target.checked }))} />
          {t("chantier.queue.option.skipHuman")}
        </label>
      </div>
      <div className="settings-rule">
        <label className="checkbox">
          <input type="checkbox" checked={defaults.resumeAfterLimit} onChange={(e) => onChange((c) => setQueueDefaults(c, { resumeAfterLimit: e.target.checked }))} />
          {t("chantier.queue.option.resumeAfterLimit")}
        </label>
      </div>
      <div className="settings-rule">
        <label className="checkbox">
          <input type="checkbox" checked={!!defaults.stepByStep} onChange={(e) => onChange((c) => setQueueDefaults(c, { stepByStep: e.target.checked }))} />
          {t("chantier.queue.option.stepByStep")}
        </label>
      </div>
      {reviewEnabled(config) && (
        <div className="settings-rule">
          <ReviewOption cwd={null} value={defaults.review ?? null} onChange={(review) => onChange((c) => setQueueDefaults(c, { review }))} />
        </div>
      )}
    </>
  );
}

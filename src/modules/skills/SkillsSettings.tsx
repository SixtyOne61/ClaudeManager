// Onglet « Skills » des réglages, visible quand le module est activé : période de comptage
// (et intervalle du rappel) et seuil de proposition.

import type { Config } from "../../api";
import { NumberSetting } from "../../components/NumberSetting";
import { t } from "../../i18n";
import {
  SKILL_THRESHOLD_MAX,
  SKILL_THRESHOLD_MIN,
  SKILL_WINDOW_MAX,
  SKILL_WINDOW_MIN,
  setSkillThreshold,
  setSkillWindowDays,
  skillSettings,
} from "./settings";

export function SkillsSettingsPanel(props: { config: Config; onChange: (change: (c: Config) => Config) => void }) {
  const { config, onChange } = props;
  const settings = skillSettings(config);
  return (
    <>
      <h3 className="settings-heading">{t("skills.module.label")}</h3>
      <p className="settings-help">{t("skills.settings.help")}</p>
      <div className="settings-rule">
        <NumberSetting
          before={t("skills.settings.windowBefore")}
          after={t("skills.settings.windowAfter")}
          min={SKILL_WINDOW_MIN}
          max={SKILL_WINDOW_MAX}
          step={1}
          value={settings.windowDays}
          disabled={false}
          onCommit={(n) => onChange((c) => setSkillWindowDays(c, n))}
        />
        <NumberSetting
          before={t("skills.settings.thresholdBefore")}
          after={t("skills.settings.thresholdAfter")}
          min={SKILL_THRESHOLD_MIN}
          max={SKILL_THRESHOLD_MAX}
          step={1}
          value={settings.threshold}
          disabled={false}
          onCommit={(n) => onChange((c) => setSkillThreshold(c, n))}
        />
      </div>
    </>
  );
}

// Réglages de l'app (menu « … » de la barre latérale), en onglets latéraux comme les
// réglages de Rider : affichage, suggestions (voir src/suggestions.ts : une case par règle
// pour la couper, le seuil de la règle « Contexte rempli », le contexte minimal de la règle
// « Cache expiré »), consigne du résumé de passation du hand off (voir src/handoff.ts),
// vérifications de fin de tour (voir ChecksSettings), langue, modules (voir src/modules/index.ts) et l'onglet de chaque module activé.
// Chaque changement est enregistré tout de suite dans config.json.

import { useState } from "react";
import type { Config, ProjectInfo } from "../api";
import { MODULES, type ModuleId } from "../modules";
import type { ReviewersFocus } from "../modules/review/ReviewSettings";
import {
  CONTEXT_THRESHOLD_MAX,
  CONTEXT_THRESHOLD_MIN,
  RULE_CACHE,
  SUGGESTION_RULES,
  isRuleEnabled,
  setCacheAlertPercent,
  setContextThreshold,
  setRuleEnabled,
  suggestionSettings,
} from "../suggestions";
import { CACHE_ALERT_PERCENT_MAX, CACHE_ALERT_PERCENT_MIN } from "../cacheWarning";
import { ARCHIVE_TRASH_DAYS_MAX, ARCHIVE_TRASH_DAYS_MIN, clampArchiveTrashDays } from "../archivePurge";
import { NumberSetting } from "./NumberSetting";
import { DEFAULT_HANDOFF_PROMPT, handoffPrompt, setHandoffPrompt } from "../handoff";
import { Modal } from "./Dialogs";
import { LanguageSettings } from "./LanguageSettings";
import { ChecksSettings } from "./ChecksSettings";
import { AccountSettings } from "./Account";
import { t, type MessageKey } from "../i18n";
import { SLEEP_MINUTES_MAX, SLEEP_MINUTES_MIN } from "../sleep";
import { TERMINAL_FONT_MAX, TERMINAL_FONT_MIN, terminalFontSize } from "../terminalFont";
import { notificationSettings } from "../notifications";
import { readPref, savePref } from "../prefs";

/** Onglets des réglages, dans l'ordre de la liste latérale, suivis de ceux des modules. */
const BASE_TABS = [
  { id: "display", labelKey: "settings.tab.display" },
  { id: "suggestions", labelKey: "settings.tab.suggestions" },
  { id: "handoff", labelKey: "settings.tab.handoff" },
  { id: "checks", labelKey: "settings.tab.checks" },
  { id: "language", labelKey: "settings.tab.language" },
  { id: "account", labelKey: "settings.tab.account" },
  { id: "modules", labelKey: "settings.tab.modules" },
] as const;
export type SettingsTab = (typeof BASE_TABS)[number]["id"] | ModuleId;

/** Dernier onglet consulté (préférence locale, comme celles de la barre latérale). */
const TAB_PREF = "claudeManager.settingsTab";
function loadTab(): SettingsTab {
  const v = readPref(TAB_PREF);
  return BASE_TABS.some((tb) => tb.id === v) || MODULES.some((m) => m.id === v) ? (v as SettingsTab) : "display";
}

/** Onglets affichés : ceux des modules désactivés, ou sans réglages, sont masqués. */
function visibleTabs(config: Config): { id: SettingsTab; labelKey: MessageKey }[] {
  return [...BASE_TABS, ...MODULES.filter((m) => m.SettingsPanel && m.enabled(config))];
}

export function SettingsDialog(props: {
  config: Config;
  projects: ProjectInfo[];
  onChange: (change: (c: Config) => Config) => void;
  onClose: () => void;
  /** Onglet ouvert d'abord (ex. Review depuis le menu des reviewers) ; sinon le dernier consulté. */
  initialTab?: SettingsTab;
  /** Ouvert depuis le menu de `/pair-review ` : section des reviewers spécialisés. */
  reviewers?: ReviewersFocus;
  /** Fait chercher les vérifications d'un projet par Claude (demande confirmation). */
  onAskChecks: (projectKey: string) => void;
  /** Projet affiché d'abord dans l'onglet « Vérifications ». */
  project?: string;
}) {
  const { config, onChange } = props;

  const savedPrompt = handoffPrompt(config);
  const [prompt, setPrompt] = useState(savedPrompt);
  const commitPrompt = () => {
    if (!prompt.trim()) setPrompt(savedPrompt);
    else if (prompt.trim() !== savedPrompt) onChange((c) => setHandoffPrompt(c, prompt));
  };

  /** Fermeture : la consigne pas encore enregistrée l'est ; les champs numériques s'enregistrent en disparaissant. */
  const close = () => {
    commitPrompt();
    props.onClose();
  };

  const [tab, setTab] = useState<SettingsTab>(() => props.initialTab ?? loadTab());
  const chooseTab = (id: SettingsTab) => {
    setTab(id);
    savePref(TAB_PREF, id);
  };

  const notify = notificationSettings(config);
  const tabs = visibleTabs(config);
  const shown: SettingsTab = tabs.some((tb) => tb.id === tab) ? tab : "modules";

  const module = MODULES.find((m) => m.id === shown);
  const panels: Record<Exclude<SettingsTab, ModuleId>, React.ReactNode> = {
    modules: (
      <>
        <h3 className="settings-heading">{t("settings.tab.modules")}</h3>
        <p className="settings-help">{t("settings.modules.help")}</p>
        {MODULES.map((m) => (
          <div key={m.id} className="settings-rule">
            <label className="checkbox">
              <input type="checkbox" checked={m.enabled(config)} onChange={(e) => onChange((c) => m.setEnabled(c, e.target.checked))} />
              {t(m.labelKey)}
            </label>
            <small className="settings-rule-help">{t(m.descriptionKey)}</small>
          </div>
        ))}
      </>
    ),
    checks: <ChecksSettings config={config} projects={props.projects} onChange={onChange} initialProject={props.project} onAsk={props.onAskChecks} />,
    language: <LanguageSettings config={config} onChange={onChange} />,
    display: (
      <>
        <h3 className="settings-heading">{t("settings.tab.display")}</h3>
        <div className="settings-rule">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={config.showTempProjects}
              onChange={(e) => onChange((c) => ({ ...c, showTempProjects: e.target.checked }))}
            />
            {t("settings.display.showTempProjects")}
          </label>
          <small className="settings-rule-help">{t("settings.display.showTempProjectsHelp")}</small>
        </div>
        <div className="settings-rule">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={config.groupTabs}
              onChange={(e) => onChange((c) => ({ ...c, groupTabs: e.target.checked }))}
            />
            {t("settings.display.groupTabs")}
          </label>
          <small className="settings-rule-help">{t("settings.display.groupTabsHelp")}</small>
        </div>
        <div className="settings-rule">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={config.reopenTabs}
              onChange={(e) => onChange((c) => ({ ...c, reopenTabs: e.target.checked }))}
            />
            {t("settings.display.reopenTabs")}
          </label>
          <small className="settings-rule-help">{t("settings.display.reopenTabsHelp")}</small>
        </div>
        <div className="settings-rule">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={config.sleepIdleTabs}
              onChange={(e) => onChange((c) => ({ ...c, sleepIdleTabs: e.target.checked }))}
            />
            {t("settings.display.sleepIdleTabs")}
          </label>
          <small className="settings-rule-help">{t("settings.display.sleepIdleTabsHelp")}</small>
          <NumberSetting
            before={t("settings.display.sleepMinutesBefore")}
            after={t("settings.display.sleepMinutesAfter")}
            min={SLEEP_MINUTES_MIN}
            max={SLEEP_MINUTES_MAX}
            step={5}
            value={config.sleepIdleMinutes}
            disabled={!config.sleepIdleTabs}
            onCommit={(n) => onChange((c) => ({ ...c, sleepIdleMinutes: n }))}
          />
        </div>
        <div className="settings-rule">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={config.archiveAutoTrash}
              onChange={(e) => onChange((c) => ({ ...c, archiveAutoTrash: e.target.checked }))}
            />
            {t("settings.display.archiveAutoTrash")}
          </label>
          <small className="settings-rule-help">{t("settings.display.archiveAutoTrashHelp")}</small>
          <NumberSetting
            before={t("settings.display.archiveTrashDaysBefore")}
            after={t("settings.display.archiveTrashDaysAfter")}
            min={ARCHIVE_TRASH_DAYS_MIN}
            max={ARCHIVE_TRASH_DAYS_MAX}
            step={1}
            value={clampArchiveTrashDays(config.archiveTrashDays)}
            disabled={!config.archiveAutoTrash}
            onCommit={(n) => onChange((c) => ({ ...c, archiveTrashDays: n }))}
          />
        </div>
        <div className="settings-rule">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={notify.enabled}
              onChange={(e) => onChange((c) => ({ ...c, notificationsEnabled: e.target.checked }))}
            />
            {t("settings.display.notifications")}
          </label>
          <small className="settings-rule-help">{t("settings.display.notificationsHelp")}</small>
          <label className="checkbox settings-sub-check">
            <input
              type="checkbox"
              checked={notify.turnEnd}
              disabled={!notify.enabled}
              onChange={(e) => onChange((c) => ({ ...c, notifyTurnEnd: e.target.checked }))}
            />
            {t("settings.display.notifyTurnEnd")}
          </label>
          <label className="checkbox settings-sub-check">
            <input
              type="checkbox"
              checked={notify.actionRequired}
              disabled={!notify.enabled}
              onChange={(e) => onChange((c) => ({ ...c, notifyActionRequired: e.target.checked }))}
            />
            {t("settings.display.notifyActionRequired")}
          </label>
        </div>
        <div className="settings-rule">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={config.showThinking}
              onChange={(e) => onChange((c) => ({ ...c, showThinking: e.target.checked }))}
            />
            {t("settings.display.showThinking")}
          </label>
          <small className="settings-rule-help">{t("settings.display.showThinkingHelp")}</small>
        </div>
        <div className="settings-rule">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={config.permissionCards}
              onChange={(e) => onChange((c) => ({ ...c, permissionCards: e.target.checked }))}
            />
            {t("settings.display.permissionCards")}
          </label>
          <small className="settings-rule-help">{t("settings.display.permissionCardsHelp")}</small>
        </div>
        <div className="settings-rule">
          <NumberSetting
            before={t("settings.display.terminalFontBefore")}
            after={t("settings.display.terminalFontAfter")}
            min={TERMINAL_FONT_MIN}
            max={TERMINAL_FONT_MAX}
            step={1}
            value={terminalFontSize(config)}
            disabled={false}
            onCommit={(n) => onChange((c) => ({ ...c, terminalFontSize: n }))}
          />
          <small className="settings-rule-help">{t("settings.display.terminalFontHelp", { min: TERMINAL_FONT_MIN, max: TERMINAL_FONT_MAX })}</small>
        </div>
      </>
    ),
    suggestions: (
      <>
        <h3 className="settings-heading">{t("settings.tab.suggestions")}</h3>
        <p className="settings-help">{t("settings.suggestions.help")}</p>
        {Object.entries(SUGGESTION_RULES).filter(([, rule]) => rule.inSettings !== false).map(([id, rule]) => {
          const enabled = isRuleEnabled(config, id);
          return (
            <div key={id} className="settings-rule">
              <label className="checkbox">
                <input type="checkbox" checked={enabled} onChange={(e) => onChange((c) => setRuleEnabled(c, id, e.target.checked))} />
                {rule.label}
              </label>
              <small className="settings-rule-help">{rule.description}</small>
              {id === "context" && (
                <NumberSetting
                  before={t("settings.suggestions.thresholdBefore")}
                  after={t("settings.suggestions.thresholdAfter")}
                  min={CONTEXT_THRESHOLD_MIN}
                  max={CONTEXT_THRESHOLD_MAX}
                  step={5}
                  value={suggestionSettings(config).contextThreshold}
                  disabled={!enabled}
                  onCommit={(n) => onChange((c) => setContextThreshold(c, n))}
                />
              )}
              {id === RULE_CACHE && (
                <NumberSetting
                  before={t("settings.suggestions.cachePercentBefore")}
                  after={t("settings.suggestions.cachePercentAfter")}
                  min={CACHE_ALERT_PERCENT_MIN}
                  max={CACHE_ALERT_PERCENT_MAX}
                  step={5}
                  value={suggestionSettings(config).cacheAlertPercent}
                  disabled={!enabled}
                  onCommit={(n) => onChange((c) => setCacheAlertPercent(c, n))}
                />
              )}
            </div>
          );
        })}
      </>
    ),
    account: <AccountSettings />,
    handoff: (
      <>
        <h3 className="settings-heading">{t("settings.tab.handoff")}</h3>
        <p className="settings-help">
          {t("settings.handoff.help")}
        </p>
        <textarea
          className="settings-textarea"
          rows={5}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onBlur={commitPrompt}
          aria-label={t("settings.handoff.promptLabel")}
        />
        <div className="settings-inline-actions">
          <button
            type="button"
            className="btn small ghost"
            disabled={prompt.trim() === DEFAULT_HANDOFF_PROMPT}
            onClick={() => {
              setPrompt(DEFAULT_HANDOFF_PROMPT);
              onChange((c) => setHandoffPrompt(c, null));
            }}
          >
            {t("settings.handoff.resetDefault")}
          </button>
        </div>
        <div className="settings-rule">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={config.handoffReview}
              onChange={(e) => onChange((c) => ({ ...c, handoffReview: e.target.checked }))}
            />
            {t("settings.handoff.review")}
          </label>
          <small className="settings-rule-help">{t("settings.handoff.reviewHelp")}</small>
        </div>
      </>
    ),
  };

  return (
    <Modal title={t("settings.title")} onClose={close} className="settings-modal">
      <form
        className="settings-form"
        onSubmit={(e) => {
          e.preventDefault();
          close();
        }}
      >
        <div className="settings-body">
          <nav className="settings-tabs" role="tablist" aria-label={t("settings.tabsLabel")}>
            {tabs.map((tb) => (
              <button
                key={tb.id}
                type="button"
                role="tab"
                aria-selected={shown === tb.id}
                className={"settings-tab" + (shown === tb.id ? " active" : "")}
                onClick={() => chooseTab(tb.id)}
              >
                {t(tb.labelKey)}
              </button>
            ))}
          </nav>
          <div className="settings-panel" role="tabpanel">
            {module?.SettingsPanel ? (
              <module.SettingsPanel config={config} projects={props.projects} onChange={onChange} reviewers={props.reviewers} />
            ) : (
              panels[shown as Exclude<SettingsTab, ModuleId>]
            )}
          </div>
        </div>
        <div className="modal-actions">
          <button type="submit" className="btn primary">
            {t("common.close")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

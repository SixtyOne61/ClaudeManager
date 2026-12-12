// Réglages de l'app (menu « … » de la barre latérale), en onglets latéraux comme les
// réglages de Rider : affichage, les suggestions (voir
// src/suggestions.ts) — une case par règle pour la couper, le seuil de la règle
// « Contexte rempli », l'inactivité et le contexte de la règle « Conversation ancienne », le
// contexte minimal de l'alerte « Cache expiré » — et
// la consigne du résumé de passation du hand off (voir
// src/handoff.ts) — les modules (voir src/modules/index.ts) et l'onglet de chaque module
// activé. Chaque changement est enregistré tout de suite dans config.json.

import { useEffect, useRef, useState } from "react";
import type { Config, ProjectInfo } from "../api";
import { MODULES } from "../modules";
import { ReviewSettingsPanel, type ReviewersFocus } from "../modules/review/ReviewSettings";
import { reviewEnabled } from "../modules/review/settings";
import { SkillsSettingsPanel } from "../modules/skills/SkillsSettings";
import { skillsEnabled } from "../modules/skills/settings";
import { ChantierSettingsPanel } from "../modules/chantier/ChantierSettings";
import { chantierEnabled } from "../modules/chantier/settings";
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
import { ARCHIVE_TRASH_DAYS_DEFAULT, ARCHIVE_TRASH_DAYS_MAX, ARCHIVE_TRASH_DAYS_MIN, clampArchiveTrashDays } from "../archivePurge";
import { DEFAULT_HANDOFF_PROMPT, handoffPrompt, setHandoffPrompt } from "../handoff";
import { Modal } from "./Dialogs";
import { LanguageSettings } from "./LanguageSettings";
import { t } from "../i18n";
import { SLEEP_MINUTES_DEFAULT, SLEEP_MINUTES_MAX, SLEEP_MINUTES_MIN } from "../sleep";
import { notificationSettings } from "../notifications";

/** Onglets des réglages, dans l'ordre de la liste latérale. */
const SETTINGS_TABS = [
  { id: "display", labelKey: "settings.tab.display" },
  { id: "suggestions", labelKey: "settings.tab.suggestions" },
  { id: "handoff", labelKey: "settings.tab.handoff" },
  { id: "language", labelKey: "settings.tab.language" },
  { id: "modules", labelKey: "settings.tab.modules" },
  // Onglets des modules, affichés seulement si le module est activé (voir `visibleTabs`).
  { id: "review", labelKey: "review.module.label" },
  { id: "skills", labelKey: "skills.module.label" },
  { id: "chantier", labelKey: "chantier.module.label" },
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number]["id"];

/** Dernier onglet consulté (préférence locale, comme celles de la barre latérale). */
const TAB_PREF = "claudeManager.settingsTab";
function loadTab(): SettingsTab {
  try {
    const v = localStorage.getItem(TAB_PREF);
    if (SETTINGS_TABS.some((tb) => tb.id === v)) return v as SettingsTab;
  } catch {
    /* stockage indisponible */
  }
  return "display";
}

/** Onglets affichés : ceux des modules désactivés sont masqués. */
function visibleTabs(config: Config) {
  const moduleOn: Partial<Record<SettingsTab, (c: Config) => boolean>> = { review: reviewEnabled, skills: skillsEnabled, chantier: chantierEnabled };
  return SETTINGS_TABS.filter((tb) => moduleOn[tb.id]?.(config) ?? true);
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
}) {
  const { config, onChange } = props;
  const saved = suggestionSettings(config).contextThreshold;
  const [threshold, setThreshold] = useState(String(saved));

  type Change = ((c: Config) => Config) | null;

  /** Seuil saisi, enregistré quand le champ perd le focus (ou à la fermeture). */
  const thresholdChange = (): Change => {
    const n = Number(threshold);
    if (!Number.isFinite(n) || threshold.trim() === "") {
      setThreshold(String(saved));
      return null;
    }
    const clamped = Math.round(Math.min(CONTEXT_THRESHOLD_MAX, Math.max(CONTEXT_THRESHOLD_MIN, n)));
    setThreshold(String(clamped));
    return clamped !== saved ? (c) => setContextThreshold(c, clamped) : null;
  };

  // Consigne du résumé de passation (hand off), enregistrée quand le champ perd le focus.
  const savedPrompt = handoffPrompt(config);
  const [prompt, setPrompt] = useState(savedPrompt);
  const promptChange = (): Change => {
    if (!prompt.trim()) {
      setPrompt(savedPrompt);
      return null;
    }
    return prompt.trim() !== savedPrompt ? (c) => setHandoffPrompt(c, prompt) : null;
  };

  // Délai de mise en veille des onglets inactifs, enregistré quand le champ perd le focus.
  const savedSleep = config.sleepIdleMinutes ?? SLEEP_MINUTES_DEFAULT;
  const [sleepMinutes, setSleepMinutes] = useState(String(savedSleep));
  const sleepChange = (): Change => {
    const n = Number(sleepMinutes);
    if (!Number.isFinite(n) || sleepMinutes.trim() === "") {
      setSleepMinutes(String(savedSleep));
      return null;
    }
    const clamped = Math.round(Math.min(SLEEP_MINUTES_MAX, Math.max(SLEEP_MINUTES_MIN, n)));
    setSleepMinutes(String(clamped));
    return clamped !== savedSleep ? (c) => ({ ...c, sleepIdleMinutes: clamped }) : null;
  };

  // Jours dans les archives avant la Corbeille, enregistrés quand le champ perd le focus.
  const savedTrashDays = clampArchiveTrashDays(config.archiveTrashDays ?? ARCHIVE_TRASH_DAYS_DEFAULT);
  const [trashDays, setTrashDays] = useState(String(savedTrashDays));
  const trashDaysChange = (): Change => {
    const n = Number(trashDays);
    if (!Number.isFinite(n) || trashDays.trim() === "") {
      setTrashDays(String(savedTrashDays));
      return null;
    }
    const clamped = clampArchiveTrashDays(n);
    setTrashDays(String(clamped));
    return clamped !== savedTrashDays ? (c) => ({ ...c, archiveTrashDays: clamped }) : null;
  };

  const commit = (change: Change) => change && onChange(change);
  const commitThreshold = () => commit(thresholdChange());
  const commitSleep = () => commit(sleepChange());
  const commitTrashDays = () => commit(trashDaysChange());
  const commitPrompt = () => commit(promptChange());

  /** Fermeture : les champs pas encore enregistrés le sont en une seule fois. */
  const close = () => {
    const changes = [thresholdChange(), sleepChange(), trashDaysChange(), promptChange()].filter((c): c is (c: Config) => Config => c !== null);
    if (changes.length) onChange((c) => changes.reduce((acc, f) => f(acc), c));
    props.onClose();
  };

  const [tab, setTab] = useState<SettingsTab>(() => props.initialTab ?? loadTab());
  const chooseTab = (id: SettingsTab) => {
    setTab(id);
    try {
      localStorage.setItem(TAB_PREF, id);
    } catch {
      /* préférence non mémorisée */
    }
  };

  const notify = notificationSettings(config);
  const tabs = visibleTabs(config);
  const shown: SettingsTab = tabs.some((tb) => tb.id === tab) ? tab : "modules";

  const panels: Record<SettingsTab, React.ReactNode> = {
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
    review: <ReviewSettingsPanel config={config} projects={props.projects} onChange={onChange} reviewers={props.reviewers} />,
    skills: <SkillsSettingsPanel config={config} onChange={onChange} />,
    chantier: <ChantierSettingsPanel config={config} onChange={onChange} />,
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
              checked={config.groupTabs !== false}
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
              checked={config.sleepIdleTabs !== false}
              onChange={(e) => onChange((c) => ({ ...c, sleepIdleTabs: e.target.checked }))}
            />
            {t("settings.display.sleepIdleTabs")}
          </label>
          <small className="settings-rule-help">{t("settings.display.sleepIdleTabsHelp")}</small>
          <label className="settings-inline">
            {t("settings.display.sleepMinutesBefore")}
            <input
              type="number"
              min={SLEEP_MINUTES_MIN}
              max={SLEEP_MINUTES_MAX}
              step={5}
              value={sleepMinutes}
              disabled={config.sleepIdleTabs === false}
              onChange={(e) => setSleepMinutes(e.target.value)}
              onBlur={commitSleep}
            />
            {t("settings.display.sleepMinutesAfter")}
          </label>
        </div>
        <div className="settings-rule">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={config.archiveAutoTrash !== false}
              onChange={(e) => onChange((c) => ({ ...c, archiveAutoTrash: e.target.checked }))}
            />
            {t("settings.display.archiveAutoTrash")}
          </label>
          <small className="settings-rule-help">{t("settings.display.archiveAutoTrashHelp")}</small>
          <label className="settings-inline">
            {t("settings.display.archiveTrashDaysBefore")}
            <input
              type="number"
              min={ARCHIVE_TRASH_DAYS_MIN}
              max={ARCHIVE_TRASH_DAYS_MAX}
              step={1}
              value={trashDays}
              disabled={config.archiveAutoTrash === false}
              onChange={(e) => setTrashDays(e.target.value)}
              onBlur={commitTrashDays}
            />
            {t("settings.display.archiveTrashDaysAfter")}
          </label>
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
              checked={config.showThinking !== false}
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
              checked={config.permissionCards !== false}
              onChange={(e) => onChange((c) => ({ ...c, permissionCards: e.target.checked }))}
            />
            {t("settings.display.permissionCards")}
          </label>
          <small className="settings-rule-help">{t("settings.display.permissionCardsHelp")}</small>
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
                <label className="settings-inline">
                  {t("settings.suggestions.thresholdBefore")}
                  <input
                    type="number"
                    min={CONTEXT_THRESHOLD_MIN}
                    max={CONTEXT_THRESHOLD_MAX}
                    step={5}
                    value={threshold}
                    disabled={!enabled}
                    onChange={(e) => setThreshold(e.target.value)}
                    onBlur={commitThreshold}
                  />
                  {t("settings.suggestions.thresholdAfter")}
                </label>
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
            {panels[shown]}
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

/**
 * Champ numérique d'un réglage, enregistré quand il perd le focus, sur Entrée, ou quand il
 * disparaît (changement d'onglet, fermeture). Une saisie vide ou invalide est abandonnée ; la
 * valeur est bornée.
 */
export function NumberSetting(props: {
  before: string;
  after: string;
  min: number;
  max: number;
  step: number;
  value: number;
  disabled: boolean;
  onCommit: (n: number) => void;
}) {
  const [text, setText] = useState(String(props.value));
  useEffect(() => setText(String(props.value)), [props.value]);
  const latest = useRef({ text, props });
  latest.current = { text, props };
  const commit = () => {
    const { text, props: p } = latest.current;
    const n = Number(text);
    if (text.trim() === "" || !Number.isFinite(n)) {
      setText(String(p.value));
      return;
    }
    const clamped = Math.round(Math.min(p.max, Math.max(p.min, n)));
    setText(String(clamped));
    if (clamped !== p.value) p.onCommit(clamped);
  };
  useEffect(() => () => commit(), []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="settings-inline">
      {props.before}
      <input
        type="number"
        min={props.min}
        max={props.max}
        step={props.step}
        value={text}
        disabled={props.disabled}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
      />
      {props.after}
    </label>
  );
}

// Onglet « Vérifications » des réglages : pour chaque projet, les commandes que l'app lance à la
// fin d'un tour qui a modifié du code (voir src/checks.ts, ADR 0013). Une commande n'est lancée
// que si sa case est cochée ; la changer la décoche. Une commande suspendue (script modifié,
// introuvable…) le dit sous sa ligne, avec de quoi la valider de nouveau.

import { useEffect, useRef, useState } from "react";
import { Plus, Sparkles, Trash2, TriangleAlert } from "lucide-react";
import { api, type CheckSuspension, type Config, type ProjectCheck, type ProjectInfo } from "../api";
import { editCheck, liftRefusal, parsePatterns, projectChecks, setProjectChecks } from "../checks";
import { AUTO_FIX_MAX, AUTO_FIX_MIN, autoFixSettings } from "../autoFix";
import { showError } from "../toasts";
import { ScriptChanges } from "./ChecksDrift";
import { NumberSetting } from "./NumberSetting";
import { t } from "../i18n";

type OnChange = (change: (c: Config) => Config) => void;

export function ChecksSettings(props: { config: Config; projects: ProjectInfo[]; onChange: OnChange; initialProject?: string | null; onAsk: (projectKey: string) => void }) {
  const { config, onChange } = props;
  const nameOf = (p: ProjectInfo) => config.projects[p.key]?.displayName || p.path?.split(/[\\/]/).pop() || p.key;
  const projects = props.projects
    .filter((p) => p.path && p.exists && !config.projects[p.key]?.archived && (!p.isTemp || config.showTempProjects || p.key === props.initialProject))
    .map((p) => ({ key: p.key, path: p.path!, name: nameOf(p) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const [chosen, setChosen] = useState(props.initialProject ?? projects.find((p) => projectChecks(config, p.key).items.length)?.key ?? "");
  const project = projects.find((p) => p.key === chosen);
  const checks = projectChecks(config, chosen);
  return (
    <>
      <h3 className="settings-heading">{t("settings.tab.checks")}</h3>
      <p className="settings-help">{t("checks.settings.help")}</p>
      <div className="settings-rule">
        <label className="settings-field">
          {t("checks.settings.project")}
          <select className="select" value={project?.key ?? ""} onChange={(e) => setChosen(e.target.value)}>
            <option value="" disabled>
              {t("checks.settings.projectChoose")}
            </option>
            {projects.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {project && (
        <>
          <div className="settings-rule">
            <label className="checkbox">
              <input type="checkbox" checked={checks.enabled} onChange={(e) => onChange((c) => setProjectChecks(c, project.key, { enabled: e.target.checked }))} />
              {t("checks.settings.enabled")}
            </label>
            <small className="settings-rule-help">{t("checks.settings.enabledHelp")}</small>
          </div>
          <div className="settings-rule">
            <label className="checkbox">
              <input
                type="checkbox"
                checked={!!checks.autoFix}
                disabled={!checks.enabled}
                onChange={(e) => onChange((c) => setProjectChecks(c, project.key, { autoFix: e.target.checked }))}
              />
              {t("checks.settings.autoFix")}
            </label>
            <small className="settings-rule-help">{t("checks.settings.autoFixHelp")}</small>
            <NumberSetting
              key={project.key}
              before={t("checks.settings.autoFixBefore")}
              after={t("checks.settings.autoFixAfter")}
              min={AUTO_FIX_MIN}
              max={AUTO_FIX_MAX}
              step={1}
              value={autoFixSettings(checks).max}
              disabled={!checks.enabled || !checks.autoFix}
              onCommit={(n) => onChange((c) => setProjectChecks(c, project.key, { autoFixMax: n }))}
            />
          </div>
          <CheckList
            key={project.key}
            path={project.path}
            saved={checks.items}
            onCommit={(items) => onChange((c) => setProjectChecks(c, project.key, { items }))}
            onValidated={(check) => onChange((c) => setProjectChecks(c, project.key, liftRefusal(projectChecks(c, project.key), check)))}
          />
          <div className="settings-rule">
            <div className="settings-inline-actions">
              <button type="button" className="btn small" onClick={() => props.onAsk(project.key)}>
                <Sparkles size={13} /> {t("checks.ask.button")}
              </button>
            </div>
            <small className="settings-rule-help">{t("checks.ask.hint")}</small>
          </div>
        </>
      )}
    </>
  );
}

interface Row {
  check: ProjectCheck;
  /** Motifs tels que tapés. */
  patterns: string;
}

const toRow = (check: ProjectCheck): Row => ({ check, patterns: check.patterns.join(", ") });

const canValidate = (r: Row) => !!r.check.command.trim() && parsePatterns(r.patterns).length > 0;

const SUSPENDED = { changed: "checks.settings.suspendedChanged", gone: "checks.settings.suspendedGone", broken: "checks.settings.suspendedBroken" } as const;

interface ListProps {
  /** Dossier du projet. */
  path: string;
  saved: ProjectCheck[];
  onCommit: (items: ProjectCheck[]) => void;
  /** Commande validée : un refus qui la gardait suspendue est oublié. */
  onValidated: (check: ProjectCheck) => void;
}

/** Liste éditable ; enregistrée quand un champ perd le focus (lignes sans commande écartées). */
function CheckList(props: ListProps) {
  const savedJson = JSON.stringify(props.saved);
  const [rows, setRows] = useState<Row[]>(() => props.saved.map(toRow));
  const latest = useRef(rows);
  latest.current = rows;
  // Suspensions de la liste enregistrée, relues à chaque enregistrement et validation.
  const [suspended, setSuspended] = useState<(CheckSuspension | null)[]>([]);
  const [validations, setValidations] = useState(0);
  useEffect(() => {
    let current = true;
    api
      .checksSuspensions(props.path, props.saved)
      .then((list) => current && setSuspended(list ?? []))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [props.path, savedJson, validations]); // eslint-disable-line react-hooks/exhaustive-deps
  const suspensionOf = (c: ProjectCheck) => {
    const i = props.saved.findIndex((s) => s.command === c.command && s.dir === c.dir);
    return c.validated && props.saved[i]?.validated ? (suspended[i] ?? null) : null;
  };
  useEffect(() => setRows(props.saved.map(toRow)), [savedJson]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (list: Row[]) => {
    const clean = list
      .map((r) => editCheck(r.check, { command: r.check.command.trim(), dir: r.check.dir.trim(), patterns: parsePatterns(r.patterns) }))
      .filter((c) => c.command);
    if (JSON.stringify(clean) !== savedJson) props.onCommit(clean);
  };
  /** Valide une commande. `shown` : texte des scripts affiché, seul validé (s'il a encore changé
   *  depuis, elle reste suspendue) ; sans lui, leur texte actuel. */
  const validate = async (i: number, shown?: Record<string, string>) => {
    const { command, dir } = rows[i].check;
    try {
      const current = await api.checksRetain(props.path, command.trim(), dir.trim());
      const scripts = shown ?? current;
      // La ligne a pu changer entre-temps.
      const next = latest.current.map((r) =>
        r.check.command === command && r.check.dir === dir ? { ...r, check: { ...editCheck(r.check, { patterns: parsePatterns(r.patterns), validated: true }), scripts } } : r,
      );
      setRows(next);
      commit(next);
      props.onValidated(rows[i].check);
      setValidations((n) => n + 1);
    } catch (e) {
      showError(e);
    }
  };
  const edit = (i: number, change: (r: Row) => Row) => rows.map((r, j) => (j === i ? change(r) : r));
  return (
    <div className="settings-rule">
      <strong className="settings-subheading">{t("checks.settings.commands")}</strong>
      {rows.map((r, i) => {
        const why = suspensionOf(r.check);
        return (
          <div key={i}>
            <div className="checks-settings-row">
              <input
                type="checkbox"
                checked={r.check.validated}
                disabled={!canValidate(r)}
                title={t(canValidate(r) ? "checks.settings.validate" : "checks.settings.validateNeeds")}
                aria-label={t("checks.settings.validate")}
                onChange={(e) => {
                  if (e.target.checked) return void validate(i);
                  const next = edit(i, (x) => ({ ...x, check: editCheck(x.check, { validated: false }) }));
                  setRows(next);
                  commit(next);
                }}
              />
              <input
                type="text"
                className="checks-settings-command"
                value={r.check.command}
                placeholder={t("checks.settings.commandPlaceholder")}
                aria-label={t("checks.settings.command")}
                onChange={(e) => setRows(edit(i, (x) => ({ ...x, check: editCheck(x.check, { command: e.target.value }) })))}
                onBlur={() => commit(rows)}
              />
              <input
                type="text"
                className="checks-settings-dir"
                value={r.check.dir}
                placeholder={t("checks.settings.dirPlaceholder")}
                aria-label={t("checks.settings.dir")}
                title={t("checks.settings.dir")}
                onChange={(e) => setRows(edit(i, (x) => ({ ...x, check: editCheck(x.check, { dir: e.target.value }) })))}
                onBlur={() => commit(rows)}
              />
              <input
                type="text"
                className="checks-settings-patterns"
                value={r.patterns}
                placeholder={t("checks.settings.patternsPlaceholder")}
                aria-label={t("checks.settings.patterns")}
                title={t("checks.settings.patterns")}
                onChange={(e) => setRows(edit(i, (x) => ({ ...x, patterns: e.target.value })))}
                onBlur={() => commit(rows)}
              />
              <button
                type="button"
                className="icon-btn danger"
                title={t("common.delete")}
                onClick={() => {
                  const next = rows.filter((_, j) => j !== i);
                  setRows(next);
                  commit(next);
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
            {why && (
              <div className="checks-settings-suspended">
                <TriangleAlert size={13} />
                <span>{t(SUSPENDED[why.kind])}</span>
                {why.kind === "changed" && <ScriptChanges before={r.check.scripts ?? {}} after={why.scripts} />}
                {why.kind !== "gone" && (
                  <button type="button" className="btn small" onClick={() => void validate(i, why.kind === "changed" ? why.scripts : (r.check.scripts ?? {}))}>
                    {t(why.kind === "changed" ? "checks.settings.revalidate" : "checks.settings.retry")}
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
      <div className="settings-inline-actions">
        <button
          type="button"
          className="btn small ghost"
          onClick={() => setRows((rs) => [...rs, toRow({ command: "", dir: "", patterns: [], validated: false })])}
        >
          <Plus size={13} /> {t("common.add")}
        </button>
      </div>
      <small className="settings-rule-help">{t("checks.settings.commandsHelp")}</small>
    </div>
  );
}

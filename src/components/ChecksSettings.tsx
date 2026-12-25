// Onglet « Vérifications » des réglages : pour chaque projet, les commandes que l'app lance à la
// fin d'un tour qui a modifié du code (voir src/checks.ts, ADR 0013). Une commande n'est lancée
// que si sa case est cochée ; la changer la décoche.

import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { Config, ProjectCheck, ProjectInfo } from "../api";
import { editCheck, parsePatterns, projectChecks, setProjectChecks } from "../checks";
import { t } from "../i18n";

type OnChange = (change: (c: Config) => Config) => void;

export function ChecksSettings(props: { config: Config; projects: ProjectInfo[]; onChange: OnChange; initialProject?: string | null }) {
  const { config, onChange } = props;
  const nameOf = (p: ProjectInfo) => config.projects[p.key]?.displayName || p.path?.split(/[\\/]/).pop() || p.key;
  const projects = props.projects
    .filter((p) => p.path && p.exists && !config.projects[p.key]?.archived && (!p.isTemp || config.showTempProjects || p.key === props.initialProject))
    .map((p) => ({ key: p.key, name: nameOf(p) }))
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
          <CheckList key={project.key} saved={checks.items} onCommit={(items) => onChange((c) => setProjectChecks(c, project.key, { items }))} />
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

/** Liste éditable ; enregistrée quand un champ perd le focus (lignes sans commande écartées). */
function CheckList(props: { saved: ProjectCheck[]; onCommit: (items: ProjectCheck[]) => void }) {
  const savedJson = JSON.stringify(props.saved);
  const [rows, setRows] = useState<Row[]>(() => props.saved.map(toRow));
  useEffect(() => setRows(props.saved.map(toRow)), [savedJson]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (list: Row[]) => {
    const clean = list
      .map((r) => editCheck(r.check, { command: r.check.command.trim(), dir: r.check.dir.trim(), patterns: parsePatterns(r.patterns) }))
      .filter((c) => c.command);
    if (JSON.stringify(clean) !== savedJson) props.onCommit(clean);
  };
  const edit = (i: number, change: (r: Row) => Row) => rows.map((r, j) => (j === i ? change(r) : r));
  return (
    <div className="settings-rule">
      <strong className="settings-subheading">{t("checks.settings.commands")}</strong>
      {rows.map((r, i) => (
        <div key={i} className="checks-settings-row">
          <input
            type="checkbox"
            checked={r.check.validated}
            disabled={!canValidate(r)}
            title={t(canValidate(r) ? "checks.settings.validate" : "checks.settings.validateNeeds")}
            aria-label={t("checks.settings.validate")}
            onChange={(e) => {
              const next = edit(i, (x) => ({ ...x, check: editCheck(x.check, { patterns: parsePatterns(x.patterns), validated: e.target.checked }) }));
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
      ))}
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

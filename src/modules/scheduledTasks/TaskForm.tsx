// Création ou modification d'une tâche planifiée (spec, « Définir une tâche »). Un choix
// impossible est grisé avec sa raison : une action selon les projets cochés, un projet selon
// l'action choisie, le compte rendu global hors de l'action *Rapport*. À la création, un modèle
// (templates.ts) préremplit tout sauf les projets.

import { useEffect, useState } from "react";
import { TriangleAlert } from "lucide-react";
import type { Config, ProjectInfo, VcsKind } from "../../api";
import { Modal } from "../../components/Dialogs";
import { confirmWarning } from "../../confirm";
import { projectLabel } from "../../format";
import { t } from "../../i18n";
import { newId, projectShown } from "../../util";
import { ACTIONS, PERMISSION_MODES, WEEK, dayName, problemText } from "./labels";
import { actionAllowed, globalAllowed, taskProblems, type Frequency, type PermissionMode, type ScheduledTask, type TaskAction } from "./task";
import { TEMPLATES, type TaskTemplate } from "./templates";
import { projectVcs } from "./vcs";

interface Props {
  config: Config;
  projects: Map<string, ProjectInfo>;
  /** null : nouvelle tâche. */
  task: ScheduledTask | null;
  onSubmit: (task: ScheduledTask) => void;
  onClose: () => void;
}

/** Gestion de versions de chaque projet ; absente : pas encore connue. */
function useProjectVcs(keys: string[], projects: Map<string, ProjectInfo>): ReadonlyMap<string, VcsKind | null> {
  const [kinds, setKinds] = useState<ReadonlyMap<string, VcsKind | null>>(() => new Map());
  const wanted = JSON.stringify(keys);
  useEffect(() => {
    let alive = true;
    for (const key of JSON.parse(wanted) as string[])
      void projectVcs(projects.get(key)).then((kind) => {
        if (alive) setKinds((m) => new Map(m).set(key, kind));
      });
    return () => {
      alive = false;
    };
    // Les projets sont lus à l'ouverture : un scan pendant la saisie ne relance pas la détection.
  }, [wanted]);
  return kinds;
}

const pad = (n: number) => String(n).padStart(2, "0");

export function TaskForm({ config, projects, task, onSubmit, onClose }: Props) {
  const [name, setName] = useState(task?.name ?? "");
  const [prompt, setPrompt] = useState(task?.prompt ?? "");
  const [checked, setChecked] = useState<string[]>(task?.projects ?? []);
  const [action, setAction] = useState<TaskAction>(task?.action ?? "report");
  const [scope, setScope] = useState<ScheduledTask["reportScope"]>(task?.reportScope ?? "perProject");
  const [kind, setKind] = useState<Frequency["kind"]>(task?.frequency.kind ?? "daily");
  const [days, setDays] = useState<number[]>(task?.frequency.kind === "weekly" ? task.frequency.days : [1]);
  const [monthDay, setMonthDay] = useState(String(task?.frequency.kind === "monthly" ? task.frequency.day : 1));
  const [time, setTime] = useState(task ? `${pad(task.frequency.hour)}:${pad(task.frequency.minute)}` : "09:00");
  const [mode, setMode] = useState<PermissionMode>(task?.permissionMode ?? "auto");
  const [enabled, setEnabled] = useState(task?.enabled ?? true);
  const [submitted, setSubmitted] = useState(false);
  /** Dernier modèle choisi : un autre remplace sans demander la consigne et le nom qui en viennent encore. */
  const [applied, setApplied] = useState<TaskTemplate | null>(null);

  const applyTemplate = async (template: TaskTemplate) => {
    const templateName = t(template.name);
    if (prompt.trim() && !(applied && prompt === t(applied.prompt))) {
      const ok = await confirmWarning(t("scheduledTasks.form.templateReplace", { name: templateName }), t("scheduledTasks.form.templateReplaceTitle"), t("scheduledTasks.form.templateReplaceOk"));
      if (!ok) return;
    }
    const { frequency: f } = template;
    // Un nom saisi à la main est gardé.
    if (!name.trim() || (applied && name === t(applied.name))) setName(templateName);
    setPrompt(t(template.prompt));
    setApplied(template);
    setAction(template.action);
    setScope(template.reportScope);
    setKind(f.kind);
    if (f.kind === "weekly") setDays(f.days);
    if (f.kind === "monthly") setMonthDay(String(f.day));
    setTime(`${pad(f.hour)}:${pad(f.minute)}`);
  };

  const label = (key: string) => projectLabel(key, projects.get(key)?.path, config);
  // Projets de la barre latérale, plus ceux déjà dans la tâche (archivés, introuvables…) pour pouvoir les décocher.
  const [choices] = useState(() => {
    const listed = [...projects.values()].filter((p) => p.path && p.exists && !p.noProject && projectShown(p, config)).map((p) => p.key);
    return [...new Set([...listed, ...(task?.projects ?? [])])].sort((a, b) => label(a).localeCompare(label(b)));
  });
  const vcs = useProjectVcs(choices, projects);
  const vcsOf = (key: string) => vcs.get(key) ?? null;
  const detecting = action !== "report" && checked.some((k) => !vcs.has(k));

  /** Raison pour laquelle l'action est impossible avec les projets cochés. */
  const actionBlocker = (a: TaskAction): string | null => {
    const refused = checked.filter((k) => !actionAllowed(a, vcsOf(k)));
    if (refused.length === 0) return null;
    if (refused.some((k) => !vcs.has(k))) return t("scheduledTasks.form.detecting");
    return problemText({ code: "needsGit", projects: refused }, label);
  };
  /** Ce qui limite un projet : dossier introuvable, ou *Rapport* seulement. */
  const projectNote = (key: string): string | null => {
    if (!projects.get(key)?.exists) return t("scheduledTasks.form.projectMissing");
    if (!vcs.has(key)) return action === "report" ? null : t("scheduledTasks.form.detecting");
    return actionAllowed("editCode", vcsOf(key)) ? null : t("scheduledTasks.form.reportOnly");
  };

  const [hour, minute] = time ? time.split(":").map(Number) : [NaN, NaN];
  const frequency: Frequency =
    kind === "weekly" ? { kind, days, hour, minute } : kind === "monthly" ? { kind, day: monthDay.trim() ? Number(monthDay) : NaN, hour, minute } : { kind, hour, minute };
  const draft: ScheduledTask = {
    id: task?.id ?? "",
    name: name.trim(),
    prompt: prompt.trim(),
    projects: checked,
    action,
    reportScope: scope,
    frequency,
    permissionMode: mode,
    enabled,
    // Recalculé à l'enregistrement (voir `saveTask`).
    handledUntil: task?.handledUntil ?? 0,
  };
  const problems = taskProblems(draft, vcsOf);
  const permission = PERMISSION_MODES.find((m) => m.id === mode);

  return (
    <Modal title={t(task ? "scheduledTasks.form.editTitle" : "scheduledTasks.form.newTitle")} onClose={onClose} className="task-modal">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setSubmitted(true);
          if (problems.length === 0) onSubmit({ ...draft, id: draft.id || newId() });
        }}
      >
        {!task && (
          <fieldset className="field task-fieldset">
            <legend>{t("scheduledTasks.form.templates")}</legend>
            <div className="task-templates">
              {TEMPLATES.map((template) => (
                <button key={template.id} type="button" className="btn small" onClick={() => void applyTemplate(template)}>
                  {t(template.name)}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        <label className="field">
          <span>{t("common.name")}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <label className="field">
          <span>{t("scheduledTasks.form.prompt")}</span>
          <textarea rows={8} value={prompt} placeholder={t("scheduledTasks.form.promptPlaceholder")} onChange={(e) => setPrompt(e.target.value)} />
        </label>

        <fieldset className="field task-fieldset">
          <legend>{t("scheduledTasks.form.action")}</legend>
          {ACTIONS.map((a) => {
            const blocker = actionBlocker(a.id);
            return (
              <label key={a.id} className={"checkbox task-choice" + (blocker ? " blocked" : "")}>
                <input
                  type="radio"
                  name="task-action"
                  checked={action === a.id}
                  disabled={!!blocker}
                  onChange={() => {
                    setAction(a.id);
                    if (!globalAllowed(a.id)) setScope("perProject");
                  }}
                />
                <span>
                  {t(a.label)}
                  <small>{blocker ?? t(a.hint)}</small>
                </span>
              </label>
            );
          })}
          {action === "cleanInPlace" && (
            <small className="task-warning">
              <TriangleAlert size={13} /> {t("scheduledTasks.form.trashNotice")}
            </small>
          )}
        </fieldset>

        <fieldset className="field task-fieldset">
          <legend>{t("scheduledTasks.form.projects")}</legend>
          <div className="task-projects">
            {choices.length === 0 && <small>{t("scheduledTasks.form.noProjects")}</small>}
            {choices.map((key) => {
              const on = checked.includes(key);
              const blocked = !on && !actionAllowed(action, vcsOf(key));
              const note = projectNote(key);
              return (
                <label key={key} className={"checkbox" + (blocked ? " blocked" : "")} title={projects.get(key)?.path ?? key}>
                  <input type="checkbox" checked={on} disabled={blocked} onChange={() => setChecked((l) => (on ? l.filter((k) => k !== key) : [...l, key]))} />
                  <span>
                    {label(key)}
                    {note && <small>{note}</small>}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        <fieldset className="field task-fieldset">
          <legend>{t("scheduledTasks.form.report")}</legend>
          <label className="checkbox">
            <input type="radio" name="task-scope" checked={scope === "perProject"} onChange={() => setScope("perProject")} />
            <span>{t("scheduledTasks.form.perProject")}</span>
          </label>
          <label className={"checkbox" + (globalAllowed(action) ? "" : " blocked")}>
            <input type="radio" name="task-scope" checked={scope === "global"} disabled={!globalAllowed(action)} onChange={() => setScope("global")} />
            <span>
              {t("scheduledTasks.form.global")}
              {!globalAllowed(action) && <small>{t("scheduledTasks.problem.globalNeedsReport")}</small>}
            </span>
          </label>
        </fieldset>

        <fieldset className="field task-fieldset">
          <legend>{t("scheduledTasks.form.frequency")}</legend>
          <div className="task-frequency">
            <select value={kind} onChange={(e) => setKind(e.target.value as Frequency["kind"])} aria-label={t("scheduledTasks.form.frequency")}>
              <option value="daily">{t("scheduledTasks.frequency.daily")}</option>
              <option value="weekly">{t("scheduledTasks.frequency.weekly")}</option>
              <option value="monthly">{t("scheduledTasks.frequency.monthly")}</option>
            </select>
            {kind === "monthly" && (
              <input type="number" min={1} max={31} value={monthDay} onChange={(e) => setMonthDay(e.target.value)} aria-label={t("scheduledTasks.form.monthDay")} />
            )}
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label={t("scheduledTasks.form.time")} />
          </div>
          {kind === "weekly" && (
            <div className="task-days">
              {WEEK.map((d) => {
                const on = days.includes(d);
                return (
                  <button key={d} type="button" className={"toggle" + (on ? " on" : "")} aria-pressed={on} onClick={() => setDays((l) => (on ? l.filter((x) => x !== d) : [...l, d]))}>
                    {dayName(d)}
                  </button>
                );
              })}
            </div>
          )}
          {kind === "monthly" && Number(monthDay) > 28 && <small>{t("scheduledTasks.form.lastDayHint")}</small>}
        </fieldset>

        <label className="field">
          <span>{t("scheduledTasks.form.permissionMode")}</span>
          <select value={mode} onChange={(e) => setMode(e.target.value as PermissionMode)}>
            {PERMISSION_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {t(m.label)}
              </option>
            ))}
          </select>
          {mode === "bypassPermissions" ? (
            <small className="task-warning">
              <TriangleAlert size={13} /> {t("scheduledTasks.form.bypassWarning")}
            </small>
          ) : (
            permission && <small>{t(permission.hint)}</small>
          )}
        </label>

        <label className="checkbox task-choice">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span>
            {t("scheduledTasks.form.enabled")}
            <small>{t("scheduledTasks.form.enabledHint")}</small>
          </span>
        </label>

        {submitted && !detecting && problems.length > 0 && (
          <ul className="task-problems" role="alert">
            {problems.map((p) => (
              <li key={p.code}>{problemText(p, label)}</li>
            ))}
          </ul>
        )}
        <div className="modal-actions">
          <button type="button" className="btn ghost" onClick={onClose}>
            {t("common.cancel")}
          </button>
          <button type="submit" className="btn primary" disabled={detecting}>
            {t(task ? "scheduledTasks.form.save" : "common.create")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// Onglet « Review » des réglages, visible quand le module est activé, en trois sous-onglets :
// Général (pitch de base du reviewer, modèle, effort, nombre maximum d'itérations), Reviewers (reviewers
// spécialisés, voir ReviewerAgentsEditor) et Projets (projets ayant des réglages propres : ajout au
// pitch, modèle, vérification, gestionnaire de versions, outils de diff ; bouton pour en ajouter un).
// Les trois sous-onglets restent montés (les inactifs sont masqués) : un reviewer en cours de
// création ou de modification, qui ne s'écrit que sur Enregistrer, survit à un changement d'onglet.

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, errorMessage, type Config, type ExternalDiffTool, type ProjectInfo, type ReviewEffort, type VcsKind, type VcsRepo } from "../../api";
import { NumberSetting } from "../../components/NumberSetting";
import { t } from "../../i18n";
import { confirmWarning } from "../../confirm";
import { projectName } from "../../format";
import { ReviewerAgentsEditor } from "./ReviewerAgentsEditor";
import { loadPref, savePref } from "../../prefs";
import {
  REVIEW_EFFORTS,
  REVIEW_MAX_ITERATIONS_MAX,
  REVIEW_MAX_ITERATIONS_MIN,
  REVIEW_MODEL_ALIASES,
  clearProjectReviewConfig,
  hasProjectReviewConfig,
  reviewProject,
  reviewSettings,
  setProjectExternalDiffTools,
  setProjectVcs,
  setReviewBasePitch,
  setReviewEffort,
  setReviewMaxIterations,
  setReviewModel,
  setReviewProject,
} from "./settings";

type OnChange = (change: (c: Config) => Config) => void;

type Section = "general" | "reviewers" | "projects";
const SECTIONS: Section[] = ["general", "reviewers", "projects"];
/** Libellés écrits en entier, pour la vérification du catalogue. */
const sectionLabel = (s: Section) =>
  s === "general" ? t("review.settings.section.general") : s === "reviewers" ? t("review.settings.section.reviewers") : t("review.settings.section.projects");
const SECTION_PREF = "claudeManager.reviewSettingsSection";
const loadSection = () => loadPref(SECTION_PREF, SECTIONS, "general");


/** Ouverture depuis le menu de `/pair-review ` : section des reviewers, sur le projet de la conversation. */
export interface ReviewersFocus {
  projectKey: string | null;
  /** « Créer un reviewer… » : formulaire de création ouvert d'emblée. */
  create: boolean;
}

export function ReviewSettingsPanel(props: { config: Config; projects: ProjectInfo[]; onChange: OnChange; reviewers?: ReviewersFocus }) {
  const { config, onChange } = props;
  const settings = reviewSettings(config);

  // Pitch de base : texte par défaut lu dans le backend.
  const [defaultPitch, setDefaultPitch] = useState("");
  useEffect(() => {
    api.reviewDefaultPitch().then(setDefaultPitch, () => {});
  }, []);
  const savedPitch = settings.basePitch ?? defaultPitch;

  // Modèle par défaut du reviewer (sans réglage), lu dans le backend.
  const [defaultModel, setDefaultModel] = useState("");
  useEffect(() => {
    api.reviewDefaultModel().then(setDefaultModel, () => {});
  }, []);
  const [pitch, setPitch] = useState(savedPitch);
  useEffect(() => setPitch(savedPitch), [savedPitch]);
  const commitPitch = () => {
    const v = pitch.trim();
    if (!v || v === defaultPitch.trim()) {
      if (settings.basePitch !== null) onChange((c) => setReviewBasePitch(c, null));
      if (!v) setPitch(defaultPitch);
    } else if (v !== (settings.basePitch ?? "").trim()) {
      onChange((c) => setReviewBasePitch(c, pitch));
    }
  };

  const projects = useMemo(
    () =>
      props.projects
        .filter((p) => !p.isTemp && p.path && !config.projects[p.key]?.archived)
        .map((p) => ({ key: p.key, path: p.path as string, name: projectName(p, config) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [props.projects, config],
  );
  const [projectKey, setProjectKey] = useState<string>("");

  // Ouvert depuis le menu des reviewers : sous-onglet Reviewers ; sinon le dernier consulté.
  const [section, setSection] = useState<Section>(() => (props.reviewers ? "reviewers" : loadSection()));
  const pickSection = (s: Section) => {
    setSection(s);
    savePref(SECTION_PREF, s);
  };
  const project = projects.find((p) => p.key === projectKey) ?? null;
  const configured = projects.filter((p) => hasProjectReviewConfig(config, p.key));
  // Le projet en cours d'ajout figure dans la liste tant qu'il est édité, même sans réglage encore.
  const listed = project && !configured.includes(project) ? [...configured, project] : configured;
  const addable = projects.filter((p) => !listed.includes(p));

  // Bouton « + Ajouter » : remplacé par une liste des projets sans réglages propres, ouverte d'emblée.
  const [adding, setAdding] = useState(false);
  const addSelect = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (!adding) return;
    try {
      addSelect.current?.showPicker();
    } catch {
      // showPicker indisponible : la liste reste simplement focalisée.
    }
  }, [adding]);

  const clearProject = async (p: { key: string; name: string }) => {
    const ok = await confirmWarning(t("review.settings.projectClearConfirm", { name: p.name }), t("review.settings.projectClearTitle"), t("common.delete"));
    if (!ok) return;
    onChange((c) => clearProjectReviewConfig(c, p.key));
    if (projectKey === p.key) setProjectKey("");
  };

  return (
    <>
      <h3 className="settings-heading">{t("review.settings.title")}</h3>
      <p className="settings-help">{t("review.settings.help")}</p>

      <div className="settings-subtabs" role="tablist">
        {SECTIONS.map((s) => (
          <button key={s} type="button" role="tab" aria-selected={section === s} className={section === s ? "settings-subtab active" : "settings-subtab"} onClick={() => pickSection(s)}>
            {sectionLabel(s)}
          </button>
        ))}
      </div>

      <div role="tabpanel" hidden={section !== "general"}>
        <div className="settings-rule">
          <strong className="settings-subheading">{t("review.settings.basePitch")}</strong>
          <textarea
            className="settings-textarea"
            rows={8}
            value={pitch}
            onChange={(e) => setPitch(e.target.value)}
            onBlur={commitPitch}
            aria-label={t("review.settings.basePitch")}
          />
          <div className="settings-inline-actions">
            <button
              type="button"
              className="btn small ghost"
              disabled={settings.basePitch === null}
              onClick={() => {
                setPitch(defaultPitch);
                onChange((c) => setReviewBasePitch(c, null));
              }}
            >
              {t("review.settings.resetPitch")}
            </button>
          </div>
        </div>

        <div className="settings-rule">
          <ModelField
            label={t("review.settings.model")}
            placeholder={t("review.settings.modelDefault", { model: defaultModel })}
            value={settings.model ?? ""}
            onCommit={(m) => onChange((c) => setReviewModel(c, m))}
          />
          <small className="settings-rule-help">{t("review.settings.modelCost")}</small>
          <div className="settings-inline-actions">
            <button type="button" className="btn small ghost" disabled={!settings.model} onClick={() => onChange((c) => setReviewModel(c, ""))}>
              {t("review.settings.resetModel")}
            </button>
          </div>
        </div>

        <div className="settings-rule">
          <label className="settings-field">
            {t("review.settings.effort")}
            <select className="select" value={settings.effort ?? ""} onChange={(e) => onChange((c) => setReviewEffort(c, (e.target.value || null) as ReviewEffort | null))}>
              <option value="">{t("review.settings.effortDefault")}</option>
              {REVIEW_EFFORTS.map((e) => (
                <option key={e} value={e}>
                  {e}
                </option>
              ))}
            </select>
          </label>
          <small className="settings-rule-help">{t("review.settings.effortHelp")}</small>
        </div>

        <div className="settings-rule">
          <NumberSetting
            before={t("review.settings.maxIterationsBefore")}
            after={t("review.settings.maxIterationsAfter")}
            min={REVIEW_MAX_ITERATIONS_MIN}
            max={REVIEW_MAX_ITERATIONS_MAX}
            step={1}
            value={settings.maxIterations}
            disabled={false}
            onCommit={(n) => onChange((c) => setReviewMaxIterations(c, n))}
          />
          <small className="settings-rule-help">{t("review.settings.maxIterationsHelp")}</small>
        </div>
      </div>

      <div role="tabpanel" hidden={section !== "reviewers"}>
        <ReviewerAgentsEditor
          projects={projects}
          initialProjectKey={props.reviewers?.projectKey}
          initialCreate={props.reviewers?.create}
          basePitch={settings.basePitch ?? null}
          defaultPitch={defaultPitch}
        />
      </div>

      <div role="tabpanel" hidden={section !== "projects"}>
        <p className="settings-help">{t("review.settings.projectHelp")}</p>
        {listed.length > 0 && (
          <ul className="review-settings-configured" aria-label={t("review.settings.projectConfigured")}>
            {listed.map((p) => {
              const isNew = !hasProjectReviewConfig(config, p.key);
              const active = p.key === projectKey;
              return (
                <li key={p.key} className={active ? "active" : undefined}>
                  <span className="review-settings-configured-name">{p.name}</span>
                  {isNew && <span className="review-settings-configured-new">{t("review.settings.projectNew")}</span>}
                  <button
                    type="button"
                    className={active ? "icon-btn bare on" : "icon-btn bare"}
                    title={t(active ? "review.settings.projectEditClose" : "review.settings.projectEdit")}
                    onClick={() => setProjectKey(active ? "" : p.key)}
                  >
                    <Pencil size={13} />
                  </button>
                  {!isNew && (
                    <button type="button" className="icon-btn danger" title={t("review.settings.projectClear")} onClick={() => clearProject(p)}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {addable.length > 0 && (
          <div className="settings-inline-actions review-settings-add">
            {adding ? (
              <select
                ref={addSelect}
                className="select"
                value=""
                autoFocus
                onChange={(e) => {
                  setProjectKey(e.target.value);
                  setAdding(false);
                }}
                onBlur={() => setAdding(false)}
                onKeyDown={(e) => e.key === "Escape" && setAdding(false)}
                aria-label={t("review.settings.projectChoose")}
              >
                <option value="" disabled>
                  {t("review.settings.projectChoose")}
                </option>
                {addable.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.name}
                  </option>
                ))}
              </select>
            ) : (
              <button type="button" className="btn small ghost" onClick={() => setAdding(true)}>
                <Plus size={13} /> {t("review.settings.projectAdd")}
              </button>
            )}
          </div>
        )}
        {project && (
          <div className="review-settings-project-card">
            <strong className="settings-subheading">{t("review.settings.projectCardTitle", { name: project.name })}</strong>
            <ProjectSection key={project.key} config={config} projectKey={project.key} path={project.path} onChange={onChange} />
          </div>
        )}
      </div>
    </>
  );
}

function ProjectSection(props: { config: Config; projectKey: string; path: string; onChange: OnChange }) {
  const { config, projectKey, onChange } = props;
  const prefs = reviewProject(config, projectKey);
  const saved = prefs.pitchAddition ?? "";
  const [addition, setAddition] = useState(saved);
  useEffect(() => setAddition(saved), [saved]);
  const savedCheck = prefs.checkCommand ?? "";
  const [check, setCheck] = useState(savedCheck);
  useEffect(() => setCheck(savedCheck), [savedCheck]);

  const forced = config.projects[projectKey]?.vcs ?? null;
  const [detected, setDetected] = useState<VcsRepo | null>(null);
  const [detectError, setDetectError] = useState("");
  const [detecting, setDetecting] = useState(false);
  const detect = (refresh: boolean) => {
    setDetecting(true);
    api
      .vcsDetect(props.path, refresh)
      .then(
        (r) => {
          setDetected(r);
          setDetectError("");
        },
        (e) => {
          setDetected(null);
          setDetectError(errorMessage(e));
        },
      )
      .finally(() => setDetecting(false));
  };
  useEffect(() => detect(false), [props.path, forced]); // eslint-disable-line react-hooks/exhaustive-deps

  const vcsLabel = (k: VcsKind) => t(k === "git" ? "review.settings.vcsGit" : k === "p4" ? "review.settings.vcsP4" : "review.settings.vcsNone");

  return (
    <>
      <div className="settings-rule">
        <strong className="settings-subheading">{t("review.settings.pitchAddition")}</strong>
        <textarea
          className="settings-textarea"
          rows={5}
          value={addition}
          placeholder={t("review.settings.pitchAdditionPlaceholder")}
          onChange={(e) => setAddition(e.target.value)}
          onBlur={() => addition !== saved && onChange((c) => setReviewProject(c, projectKey, { pitchAddition: addition }))}
          aria-label={t("review.settings.pitchAddition")}
        />
      </div>
      <div className="settings-rule">
        <ModelField
          label={t("review.settings.projectModel")}
          placeholder={t("review.settings.projectModelDefault")}
          value={prefs.model ?? ""}
          onCommit={(m) => onChange((c) => setReviewProject(c, projectKey, { model: m }))}
        />
      </div>
      <div className="settings-rule">
        <label className="settings-field">
          {t("review.settings.checkCommand")}
          <input
            type="text"
            value={check}
            placeholder={t("review.settings.checkCommandPlaceholder")}
            onChange={(e) => setCheck(e.target.value)}
            onBlur={() => check.trim() !== savedCheck && onChange((c) => setReviewProject(c, projectKey, { checkCommand: check }))}
          />
        </label>
        <small className="settings-rule-help">{t("review.settings.checkCommandHelp")}</small>
      </div>
      <div className="settings-rule">
        <label className="settings-field">
          {t("review.settings.vcs")}
          <select
            className="select"
            value={forced ?? "auto"}
            onChange={(e) => onChange((c) => setProjectVcs(c, projectKey, e.target.value === "auto" ? null : (e.target.value as VcsKind)))}
          >
            <option value="auto">{t("review.settings.vcsAuto")}</option>
            <option value="git">{t("review.settings.vcsGit")}</option>
            <option value="p4">{t("review.settings.vcsP4")}</option>
            <option value="none">{t("review.settings.vcsNone")}</option>
          </select>
        </label>
        <small className="settings-rule-help review-settings-detected">
          {detecting
            ? t("review.settings.vcsDetecting")
            : detected
              ? detected.kind === "p4" && detected.client
                ? t("review.settings.vcsDetectedP4", { client: detected.client })
                : t("review.settings.vcsDetected", { kind: vcsLabel(detected.kind) })
              : detectError}
          {!detecting && (
            <button type="button" className="link-btn" onClick={() => detect(true)}>
              {t("review.settings.vcsRedetect")}
            </button>
          )}
        </small>
      </div>
      <ExternalDiffToolsField
        saved={config.projects[projectKey]?.externalDiffTools ?? []}
        onCommit={(tools) => onChange((c) => setProjectExternalDiffTools(c, projectKey, tools))}
      />
    </>
  );
}

/** Liste éditable motif → commande ; enregistrée quand un champ perd le focus (lignes vides écartées). */
function ExternalDiffToolsField(props: { saved: ExternalDiffTool[]; onCommit: (tools: ExternalDiffTool[]) => void }) {
  const savedJson = JSON.stringify(props.saved);
  const [rows, setRows] = useState<ExternalDiffTool[]>(props.saved);
  useEffect(() => setRows(props.saved), [savedJson]); // eslint-disable-line react-hooks/exhaustive-deps
  const commit = (list: ExternalDiffTool[]) => {
    const clean = list
      .map((r): ExternalDiffTool => ({
        pattern: r.pattern.trim(),
        command: r.command.trim(),
      }))
      .filter((r) => r.pattern || r.command);
    if (JSON.stringify(clean) !== savedJson) props.onCommit(clean);
  };
  const edit = (i: number, patch: Partial<ExternalDiffTool>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <div className="settings-rule">
      <strong className="settings-subheading">{t("review.settings.diffTools")}</strong>
      {rows.map((r, i) => (
        <div key={i} className="review-settings-difftool">
          <input
            type="text"
            className="review-settings-difftool-pattern"
            value={r.pattern}
            placeholder={t("review.settings.diffToolPatternPlaceholder")}
            aria-label={t("review.settings.diffToolPattern")}
            onChange={(e) => edit(i, { pattern: e.target.value })}
            onBlur={() => commit(rows)}
          />
          <input
            type="text"
            className="review-settings-difftool-command"
            value={r.command}
            placeholder={t("review.settings.diffToolCommandPlaceholder", { old: "{old}", new: "{new}" })}
            aria-label={t("review.settings.diffToolCommand")}
            onChange={(e) => edit(i, { command: e.target.value })}
            onBlur={() => commit(rows)}
          />
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              const next = rows.filter((_, j) => j !== i);
              setRows(next);
              commit(next);
            }}
          >
            {t("review.settings.diffToolRemove")}
          </button>
        </div>
      ))}
      <div className="settings-inline-actions">
        <button type="button" className="btn small ghost" onClick={() => setRows((rs) => [...rs, { pattern: "", command: "" }])}>
          {t("review.settings.diffToolAdd")}
        </button>
      </div>
      <small className="settings-rule-help">{t("review.settings.diffToolsHelp", { old: "{old}", new: "{new}" })}</small>
      <small className="settings-rule-help">{t("review.settings.diffToolsUnrealHelp")}</small>
      <small className="settings-rule-help review-settings-difftool-example">{t("review.settings.diffToolsExample", { old: "{old}", new: "{new}" })}</small>
    </div>
  );
}

/** Champ de modèle, avec les alias proposés ; enregistré quand il perd le focus. */
function ModelField(props: { label: string; placeholder: string; value: string; onCommit: (m: string) => void }) {
  const [text, setText] = useState(props.value);
  useEffect(() => setText(props.value), [props.value]);
  return (
    <label className="settings-field">
      {props.label}
      <input
        type="text"
        list="review-model-aliases"
        value={text}
        placeholder={props.placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => text.trim() !== props.value && props.onCommit(text)}
      />
      <datalist id="review-model-aliases">
        {REVIEW_MODEL_ALIASES.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
    </label>
  );
}

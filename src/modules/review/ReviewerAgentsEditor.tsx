// Section « Reviewers spécialisés » de l'onglet Review des réglages (voir
// .scratch/reviewers-specialises/spec.md et ADR 0010) : liste des agents de Claude Code
// personnels puis du projet choisi, création, modification, suppression, ouverture du fichier.
// Pendant une création ou une modification, la liste est masquée (elle revient à l'enregistrement
// ou à l'annulation) ; le choix du projet reste affiché pendant une création, pour l'emplacement
// « ce projet ».
// L'app n'écrit un fichier d'agent que sur Enregistrer ou Supprimer ; le backend conserve tout ce
// que l'éditeur ne connaît pas (src-tauri/src/review/agents.rs).

import { ask } from "@tauri-apps/plugin-dialog";
import { ExternalLink, Pencil, Plus, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, errorMessage, type ReviewerAgent, type ReviewerAgentVcs } from "../../api";
import { t } from "../../i18n";
import {
  agentFormOf,
  formFields,
  newAgentForm,
  sortAgentsForEditor,
  takenNames,
  validateAgentForm,
  type AgentForm,
  type AgentFormErrors,
  type ModelChoice,
} from "./agentForm";

/** Texte d'un fichier d'agent inutilisable (clés écrites en entier, pour la vérification du catalogue). */
const agentErrorLabel = (e: NonNullable<ReviewerAgent["error"]>) =>
  e === "unreadable"
    ? t("review.agents.error.unreadable")
    : e === "missingHeader"
      ? t("review.agents.error.missingHeader")
      : t("review.agents.error.invalidHeader");

interface Project {
  key: string;
  path: string;
  name: string;
}

/** Reviewer ouvert dans le formulaire : `path` null pour une création. */
interface Editing {
  path: string | null;
  fingerprint: string | null;
  form: AgentForm;
}

/** Message après un enregistrement ou une suppression (Perforce), ou une erreur. */
type Notice = { kind: "info" | "error"; text: string; conflict?: boolean };

const MODEL_CHOICES: ModelChoice[] = ["inherit", "opus", "sonnet", "haiku", "other"];

/** Erreur codée `review.agentChanged` du backend (fichier modifié ailleurs). */
function isConflict(e: unknown): boolean {
  return String(e).includes('"uiError":"review.agentChanged"');
}

/** Ce que l'app a fait dans Perforce (changelist par défaut), ou null hors p4. */
function vcsNotice(vcs: ReviewerAgentVcs): Notice | null {
  if (vcs.error) return { kind: "error", text: t("review.agents.p4Error", { detail: vcs.error }) };
  if (!vcs.actions.length) return null;
  const list = vcs.actions.map((a) => `p4 ${a.verb} ${a.path}`).join(" · ");
  return { kind: "info", text: t("review.agents.p4Done", { actions: list }) };
}

export function ReviewerAgentsEditor(props: {
  projects: Project[];
  /** Projet choisi d'abord (celui de la conversation, depuis le menu de `/pair-review `). */
  initialProjectKey?: string | null;
  /** Ouvrir d'emblée le formulaire de création (« Créer un reviewer… » du menu). */
  initialCreate?: boolean;
  /** Pitch de base des réglages (null : défaut) et pitch par défaut, pour pré-remplir le prompt. */
  basePitch: string | null;
  defaultPitch: string;
}) {
  const { projects } = props;
  const [projectKey, setProjectKey] = useState<string>(() => (props.initialProjectKey && projects.some((p) => p.key === props.initialProjectKey) ? props.initialProjectKey : ""));
  const project = projects.find((p) => p.key === projectKey) ?? null;
  const cwd = project?.path ?? null;

  const [agents, setAgents] = useState<ReviewerAgent[]>([]);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    setLoading(true);
    return api
      .listReviewerAgents(cwd)
      .then((list) => setAgents(sortAgentsForEditor(list)))
      .catch(() => setAgents([]))
      .finally(() => setLoading(false));
  }, [cwd]);
  useEffect(() => {
    void reload();
  }, [reload]);

  const [editing, setEditing] = useState<Editing | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const startCreate = () => {
    setNotice(null);
    setShowErrors(false);
    setEditing({ path: null, fingerprint: null, form: newAgentForm(project ? "project" : "personal", props.basePitch, props.defaultPitch) });
  };

  // « Créer un reviewer… » depuis le menu : formulaire ouvert dès que le pitch par défaut est lu.
  const created = useRef(false);
  useEffect(() => {
    if (!props.initialCreate || created.current || !props.defaultPitch) return;
    created.current = true;
    startCreate();
  }, [props.initialCreate, props.defaultPitch]); // eslint-disable-line react-hooks/exhaustive-deps

  // Autre projet : un reviewer ouvert en modification ne vaut plus. Une création est gardée : son
  // emplacement « ce projet » suit le projet choisi, affiché dans le formulaire.
  useEffect(() => {
    setEditing((e) => (e && e.path !== null ? null : e));
  }, [projectKey]);

  const startEdit = async (a: ReviewerAgent) => {
    setNotice(null);
    setShowErrors(false);
    try {
      const opened = await api.readReviewerAgent(a.path);
      setEditing({ path: opened.path, fingerprint: opened.fingerprint, form: agentFormOf(a.location, opened.fields) });
    } catch (e) {
      setNotice({ kind: "error", text: errorMessage(e) });
    }
  };

  /** Conflit : relit le fichier (les modifications du formulaire sont perdues). */
  const reloadEditing = async () => {
    if (!editing?.path) return;
    const location = editing.form.location;
    setNotice(null);
    try {
      const opened = await api.readReviewerAgent(editing.path);
      setEditing({ path: opened.path, fingerprint: opened.fingerprint, form: agentFormOf(location, opened.fields) });
    } catch (e) {
      // Fichier supprimé ailleurs : le formulaire se ferme, la liste est relue.
      setEditing(null);
      setNotice({ kind: "error", text: errorMessage(e) });
    }
    void reload();
  };

  const errors: AgentFormErrors = useMemo(
    () => (editing ? validateAgentForm(editing.form, takenNames(agents, editing.form.location, editing.path), !!project) : {}),
    [editing, agents, project],
  );

  const save = async () => {
    if (!editing) return;
    setShowErrors(true);
    if (Object.keys(errors).length) return;
    setSaving(true);
    setNotice(null);
    try {
      const saved = await api.saveReviewerAgent(editing.form.location, cwd, editing.path, formFields(editing.form), editing.fingerprint);
      setEditing(null);
      setNotice(vcsNotice(saved.vcs) ?? { kind: "info", text: t("review.agents.saved", { path: saved.path }) });
      void reload();
    } catch (e) {
      setNotice({ kind: "error", text: isConflict(e) ? t("review.agents.conflict") : errorMessage(e), conflict: isConflict(e) && !!editing.path });
    } finally {
      setSaving(false);
    }
  };

  const remove = async (a: ReviewerAgent) => {
    setNotice(null);
    let fingerprint: string;
    try {
      fingerprint = (await api.readReviewerAgent(a.path)).fingerprint;
    } catch (e) {
      setNotice({ kind: "error", text: errorMessage(e) });
      return;
    }
    const ok = await ask(t("review.agents.deleteConfirm", { name: a.name, path: a.path }), {
      title: t("review.agents.deleteTitle"),
      kind: "warning",
      okLabel: t("common.delete"),
      cancelLabel: t("common.cancel"),
    });
    if (!ok) return;
    try {
      const vcs = await api.deleteReviewerAgent(a.path, fingerprint);
      if (editing?.path === a.path) setEditing(null);
      setNotice(vcsNotice(vcs) ?? { kind: "info", text: t("review.agents.deleted", { path: a.path }) });
    } catch (e) {
      setNotice({ kind: "error", text: isConflict(e) ? t("review.agents.conflictDelete") : errorMessage(e) });
    }
    void reload();
  };

  const openFile = (path: string) => api.openReviewerAgent(path).catch((e) => setNotice({ kind: "error", text: errorMessage(e) }));

  const patch = (p: Partial<AgentForm>) => setEditing((e) => (e ? { ...e, form: { ...e.form, ...p } } : e));
  const shown = showErrors ? errors : {};

  return (
    <div className="settings-rule reviewer-agents" id="review-agents">
      <small className="settings-rule-help">{t("review.agents.help")}</small>
      {(!editing || editing.path === null) && (
        <label className="settings-field">
          {t("review.agents.project")}
          <select className="select" value={projectKey} onChange={(e) => setProjectKey(e.target.value)}>
            <option value="">{t("review.agents.projectNone")}</option>
            {projects.map((p) => (
              <option key={p.key} value={p.key}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}

      {editing ? null : loading && agents.length === 0 ? (
        <small className="settings-rule-help">{t("review.agents.loading")}</small>
      ) : agents.length === 0 ? (
        <small className="settings-rule-help">{t(project ? "review.agents.empty" : "review.agents.emptyPersonal")}</small>
      ) : (
        <ul className="reviewer-agents-list" aria-label={t("review.agents.title")}>
          {agents.map((a) => {
            return (
              <li key={a.path} className={a.masked || a.error ? "dimmed" : undefined}>
                <div className="reviewer-agents-main">
                  <span className="reviewer-agents-name" title={a.path}>
                    {a.name}
                  </span>
                  <span className="reviewer-agents-badge">{t(a.location === "project" ? "review.menu.project" : "review.menu.personal")}</span>
                  <span className="reviewer-agents-model">{a.model ?? t("review.agents.modelInherited")}</span>
                  {a.masked && <span className="reviewer-agents-warn">{t("review.agents.masked")}</span>}
                  {a.error && <span className="reviewer-agents-error">{agentErrorLabel(a.error)}</span>}
                  {a.description && <span className="reviewer-agents-desc">{a.description}</span>}
                </div>
                {!a.error && (
                  <button type="button" className="icon-btn bare" title={t("review.agents.edit")} onClick={() => void startEdit(a)}>
                    <Pencil size={13} />
                  </button>
                )}
                <button type="button" className="icon-btn bare" title={t("review.agents.openFile")} onClick={() => void openFile(a.path)}>
                  <ExternalLink size={13} />
                </button>
                {!a.error && (
                  <button type="button" className="icon-btn danger" title={t("review.agents.delete")} onClick={() => void remove(a)}>
                    <Trash2 size={13} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {notice && (
        <div className={"reviewer-agents-notice " + notice.kind} role={notice.kind === "error" ? "alert" : "status"}>
          {notice.text}
          {notice.conflict && (
            <button type="button" className="link-btn" onClick={() => void reloadEditing()}>
              {t("review.agents.reload")}
            </button>
          )}
        </div>
      )}

      {!editing && (
        <div className="settings-inline-actions">
          <button type="button" className="btn small ghost" onClick={startCreate}>
            <Plus size={13} /> {t("review.agents.create")}
          </button>
        </div>
      )}

      {editing && (
        <form
          className="reviewer-agents-form"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <strong className="settings-subheading">{editing.path ? t("review.agents.editTitle", { name: editing.form.name }) : t("review.agents.createTitle")}</strong>
          {editing.path ? (
            <small className="settings-rule-help reviewer-agents-path" title={editing.path}>
              {editing.path}
            </small>
          ) : (
            <>
              <label className="settings-field">
                {t("review.agents.location")}
                <select className="select" value={editing.form.location} onChange={(e) => patch({ location: e.target.value as AgentForm["location"] })}>
                  <option value="project">{project ? t("review.agents.locationProject", { name: project.name }) : t("review.agents.locationProjectNone")}</option>
                  <option value="personal">{t("review.agents.locationPersonal")}</option>
                </select>
              </label>
              {shown.location && <small className="reviewer-agents-field-error">{t(shown.location)}</small>}
            </>
          )}
          <label className="settings-field">
            {t("review.agents.name")}
            <input type="text" value={editing.form.name} placeholder={t("review.agents.namePlaceholder")} onChange={(e) => patch({ name: e.target.value })} spellCheck={false} autoFocus={!editing.path} />
          </label>
          {shown.name ? (
            <small className="reviewer-agents-field-error">{t(shown.name, { name: editing.form.name.trim() })}</small>
          ) : (
            <small className="settings-rule-help">{t("review.agents.nameHelp")}</small>
          )}
          <label className="settings-field reviewer-agents-wide">
            {t("review.agents.description")}
            <input type="text" value={editing.form.description} placeholder={t("review.agents.descriptionPlaceholder")} onChange={(e) => patch({ description: e.target.value })} />
          </label>
          {shown.description && <small className="reviewer-agents-field-error">{t(shown.description)}</small>}
          <label className="settings-field">
            {t("review.agents.model")}
            <select className="select" value={editing.form.modelChoice} onChange={(e) => patch({ modelChoice: e.target.value as ModelChoice })}>
              {MODEL_CHOICES.map((m) => (
                <option key={m} value={m}>
                  {m === "inherit" ? t("review.agents.modelInherit") : m === "other" ? t("review.agents.modelOther") : m}
                </option>
              ))}
            </select>
            {editing.form.modelChoice === "other" && (
              <input type="text" value={editing.form.customModel} placeholder={t("review.agents.modelOtherPlaceholder")} onChange={(e) => patch({ customModel: e.target.value })} spellCheck={false} />
            )}
          </label>
          {shown.model && <small className="reviewer-agents-field-error">{t(shown.model)}</small>}
          <strong className="settings-subheading">{t("review.agents.prompt")}</strong>
          <textarea className="settings-textarea" rows={10} value={editing.form.prompt} onChange={(e) => patch({ prompt: e.target.value })} aria-label={t("review.agents.prompt")} />
          <small className="settings-rule-help">{t("review.agents.promptHelp")}</small>
          <small className="settings-rule-help">{t("review.agents.toolsHelp")}</small>
          <div className="settings-inline-actions">
            <button type="submit" className="btn small primary" disabled={saving}>
              {t("review.agents.save")}
            </button>
            <button type="button" className="btn small ghost" onClick={() => setEditing(null)}>
              {t("common.cancel")}
            </button>
            {editing.path && (
              <button type="button" className="btn small ghost" onClick={() => void openFile(editing.path as string)}>
                <ExternalLink size={13} /> {t("review.agents.openFile")}
              </button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}

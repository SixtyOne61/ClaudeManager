// Vue « Skills » (menu « … » de la barre latérale, palette) : skills et anciennes commandes trouvés sur
// disque pour un projet, groupés par origine, avec leur contenu mis en forme. Consultation
// seulement. À ne pas confondre avec le module Skills (propositions de skills).

import { useEffect, useMemo, useState } from "react";
import { FileText, FolderOpen, RefreshCw, Search, X } from "lucide-react";
import { api, type Config, type ProjectInfo } from "../api";
import { t, type MessageKey } from "../i18n";
import { projectName } from "../format";
import { projectShown } from "../util";
import { renderMarkdown } from "../markdown";
import { onMarkdownClick } from "../markdownLinks";
import { useHighlighter } from "../highlight";
import { groupSkills, searchSkills, type SkillFile, type SkillOrigin } from "../skillFiles";

interface Props {
  config: Config;
  projects: Map<string, ProjectInfo>;
  /** Projet choisi à l'ouverture (le dernier affiché). */
  initialProject: string | null;
  onError: (e: unknown) => void;
}

const GROUP_LABEL: Record<SkillOrigin, MessageKey> = {
  user: "app.skills.group.user",
  project: "app.skills.group.project",
  plugin: "app.skills.group.plugin",
};

/** Origine de celui qui masque un skill. */
function maskLabel(masker: SkillFile | undefined): string {
  if (masker?.source === "plugin") return t("app.skills.maskedByPlugin", { plugin: masker.plugin ?? "" });
  return t(masker?.source === "project" ? "app.skills.maskedByProject" : "app.skills.maskedByUser");
}

export function SkillsView({ config, projects, initialProject, onError }: Props) {
  const [projectKey, setProjectKey] = useState(initialProject ?? "");
  // null : lecture en cours.
  const [skills, setSkills] = useState<SkillFile[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState("");
  const [selectedPath, setSelectedPath] = useState<string | null>(null);

  const choices = [...projects.values()]
    .filter((p) => p.path && p.exists && (projectShown(p, config) || p.key === projectKey))
    .map((p) => ({ key: p.key, path: p.path!, name: projectName(p, config) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const project = choices.find((p) => p.key === projectKey);
  const cwd = project?.path ?? null;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .skillFiles(cwd)
      .then(
        (l) => alive && setSkills(l),
        (e) => {
          if (!alive) return;
          setSkills([]);
          onError(e);
        },
      )
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [cwd, refresh]);

  const groups = useMemo(() => groupSkills(searchSkills(skills ?? [], query)), [skills, query]);
  const selected = skills?.find((s) => s.path === selectedPath) ?? null;
  const maskerOf = (s: SkillFile) => skills?.find((x) => x.path === s.maskedBy);

  return (
    <main className="main">
      <header className="project-header">
        <div className="project-title">
          <h2>{t("app.skills.title")}</h2>
          <span className="usage-actions">
            <select
              className="select"
              aria-label={t("app.skills.project")}
              value={project?.key ?? ""}
              onChange={(e) => {
                setProjectKey(e.target.value);
                setSkills(null);
              }}
            >
              <option value="">{t("app.skills.noProject")}</option>
              {choices.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                </option>
              ))}
            </select>
            <button className="icon-btn" title={t("app.skills.refresh")} onClick={() => setRefresh((n) => n + 1)} disabled={loading}>
              <RefreshCw size={15} className={loading ? "spin" : ""} />
            </button>
          </span>
        </div>
        <p className="muted">{t("app.skills.intro")}</p>
      </header>
      <div className="skills-view">
        <div className="skills-list">
          <div className="search-bar">
            <Search size={15} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("app.skills.search")} />
            {query && (
              <button className="icon-btn" onClick={() => setQuery("")} title={t("common.clear")}>
                <X size={14} />
              </button>
            )}
          </div>
          <div className="skills-groups">
            {skills === null ? (
              <p className="muted">{t("app.skills.loading")}</p>
            ) : groups.length === 0 ? (
              <p className="muted">{t(skills.length === 0 ? "app.skills.empty" : "app.skills.noMatch")}</p>
            ) : (
              groups.map((g) => (
                <section key={g.origin}>
                  <h3 className="archives-heading">
                    {t(GROUP_LABEL[g.origin])} ({g.skills.length})
                  </h3>
                  {g.skills.map((s) => (
                    <button
                      key={s.path}
                      className={"skills-row" + (s.path === selected?.path ? " selected" : "") + (s.maskedBy ? " masked" : "")}
                      onClick={() => setSelectedPath(s.path)}
                      title={s.path}
                    >
                      <span className="skills-row-name">
                        {s.name}
                        {s.command && <span className="tag">{t("app.skills.command")}</span>}
                      </span>
                      {s.maskedBy && <span className="skills-row-mask">{maskLabel(maskerOf(s))}</span>}
                      <span className="skills-row-desc">{s.description}</span>
                    </button>
                  ))}
                </section>
              ))
            )}
          </div>
        </div>
        {selected ? (
          <SkillDetail key={selected.path} skill={selected} masker={maskerOf(selected)} cwd={cwd} refresh={refresh} onError={onError} />
        ) : (
          <div className="skills-detail">
            <div className="empty">{t("app.skills.choose")}</div>
          </div>
        )}
      </div>
    </main>
  );
}

function SkillDetail({ skill, masker, cwd, refresh, onError }: { skill: SkillFile; masker: SkillFile | undefined; cwd: string | null; refresh: number; onError: (e: unknown) => void }) {
  // null : lecture en cours.
  const [text, setText] = useState<string | null>(null);
  // `hl` : rendu refait en couleur quand le moteur de coloration est chargé.
  const hl = useHighlighter();
  const html = useMemo(() => renderMarkdown(text ?? ""), [text, hl]);

  useEffect(() => {
    let alive = true;
    api.skillFileRead(cwd, skill.path).then(
      (s) => alive && setText(s),
      (e) => {
        if (!alive) return;
        setText("");
        onError(e);
      },
    );
    return () => {
      alive = false;
    };
  }, [cwd, skill.path, refresh]);

  return (
    <article className="skills-detail">
      <div className="skills-detail-head">
        <h3>{skill.name}</h3>
        <button className="btn small" onClick={() => api.skillFileOpen(cwd, skill.path).catch(onError)}>
          <FileText size={13} /> {t("app.skills.openFile")}
        </button>
        <button className="btn small" onClick={() => api.openFolder(skill.folder).catch(onError)}>
          <FolderOpen size={13} /> {t("app.skills.openFolder")}
        </button>
      </div>
      <p className="skills-path">{skill.path}</p>
      {skill.maskedBy && (
        <p className="skills-mask">
          {maskLabel(masker)} <span className="skills-path">{skill.maskedBy}</span>
        </p>
      )}
      {!skill.userInvocable && <p className="muted">{t("app.skills.notInvocable")}</p>}
      {skill.description && <p>{skill.description}</p>}
      {text === null ? (
        <p className="muted">{t("app.skills.loading")}</p>
      ) : (
        <div className="skills-content markdown" onClick={onMarkdownClick} dangerouslySetInnerHTML={{ __html: html }} />
      )}
    </article>
  );
}

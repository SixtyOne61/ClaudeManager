// Actions sur les projets et les catégories (créées à chaque rendu par `App`).

import type { Dispatch } from "react";
import { api, type Category, type Config, type ProjectInfo } from "../api";
import type { NewProjectResult } from "../components/Dialogs";
import { setConfig, updateConfig as saveConfigChange } from "../configStore";
import { confirmWarning } from "../confirm";
import { t } from "../i18n";
import { updateScheduledTasks } from "../modules/scheduledTasks/store";
import { withoutProject } from "../modules/scheduledTasks/task";
import { showError } from "../toasts";
import { newId } from "../util";
import type { ViewAction } from "../view";

interface Context {
  /** Un échec d'enregistrement est déjà signalé. */
  updateConfig: (change: (c: Config) => Config) => Promise<void>;
  refresh: () => Promise<void>;
  dispatch: Dispatch<ViewAction>;
}

export function projectActions({ updateConfig, refresh, dispatch }: Context) {
  const setProjectPref = (key: string, patch: Partial<Config["projects"][string]>) =>
    updateConfig((c) => ({ ...c, projects: { ...c.projects, [key]: { ...c.projects[key], ...patch } } }));

  /** Place un projet dans une catégorie (null = Non classés). */
  const moveProject = (key: string, categoryId: string | null) =>
    updateConfig((c) => ({
      ...c,
      categories: c.categories.map((cat) => {
        const keys = cat.projectKeys.filter((k) => k !== key);
        return { ...cat, projectKeys: cat.id === categoryId ? [...keys, key] : keys };
      }),
    }));

  const addCategory = (name: string) =>
    updateConfig((c) => ({ ...c, categories: [...c.categories, { id: newId(), name, color: null, projectKeys: [] }] }));

  const renameCategory = (id: string, name: string) =>
    updateConfig((c) => ({ ...c, categories: c.categories.map((x) => (x.id === id ? { ...x, name } : x)) }));

  const deleteCategory = async (cat: Category) => {
    const ok = await confirmWarning(t("app.category.deleteConfirm", { name: cat.name, count: cat.projectKeys.length }), t("app.category.deleteTitle"), t("common.delete"));
    if (ok) updateConfig((c) => ({ ...c, categories: c.categories.filter((x) => x.id !== cat.id) }));
  };

  /** Ajoute un projet et le range. Renvoie sa clé (null : échec, signalé). */
  const addProject = async (r: NewProjectResult): Promise<string | null> => {
    try {
      const key = await api.addProject(r.path, r.language);
      // add_project a enregistré le chemin côté backend : on repart de la config à jour.
      setConfig(await api.getConfig());
      await saveConfigChange((c) => ({
        ...c,
        projects: { ...c.projects, [key]: { ...c.projects[key], ...(r.displayName ? { displayName: r.displayName } : {}) } },
        categories: c.categories.map((cat) => {
          const keys = cat.projectKeys.filter((k) => k !== key);
          return { ...cat, projectKeys: cat.id === r.categoryId ? [...keys, key] : keys };
        }),
      }));
      await refresh();
      return key;
    } catch (e) {
      showError(e);
      return null;
    }
  };

  /** Retire un projet sans conversation de la liste (le dossier n'est pas touché). */
  const forgetProject = (p: ProjectInfo) => {
    updateConfig((c) => {
      const projectsPrefs = { ...c.projects };
      delete projectsPrefs[p.key];
      return {
        ...c,
        projects: projectsPrefs,
        categories: c.categories.map((cat) => ({ ...cat, projectKeys: cat.projectKeys.filter((k) => k !== p.key) })),
      };
    }).then(refresh);
    // Module désactivé ou non : ses données restent, le projet n'y est plus.
    updateScheduledTasks((tasks) => withoutProject(tasks, p.key)).catch(showError);
    dispatch({ type: "deselectProject", key: p.key });
  };

  return { setProjectPref, moveProject, addCategory, renameCategory, deleteCategory, addProject, forgetProject };
}

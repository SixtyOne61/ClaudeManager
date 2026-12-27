// Ce que montre la zone principale : vue sélectionnée (projet, hub, Chantier, archives, usage,
// skills, tâches planifiées), recherche globale, résultat repéré et onglet de conversation
// affiché. Un seul état, modifié par `viewReducer` : chaque point d'entrée (barre latérale,
// onglets, palette, raccourcis, notifications, recherche) passe par les mêmes règles.
//
// - Un onglet affiché ferme la recherche ; ouvrir la recherche quitte l'onglet.
// - La sélection suit la conversation affichée (`TabOwner`) : son projet, sauf si la vue
//   sélectionnée la contient déjà (son projet, son Chantier ou un hub dont elle est membre).

import type { Selection } from "./components/Sidebar";
import type { SearchFocus } from "./components/GlobalSearch";

export interface View {
  selection: Selection;
  searchOpen: boolean;
  /** Dernier résultat de recherche ouvert, montré dans sa vue ou sa conversation. */
  focus: SearchFocus | null;
  /** Onglet de conversation affiché (null : la vue sélectionnée). */
  activeTab: string | null;
}

/** Où se trouve la conversation d'un onglet (null : inconnue, la sélection ne bouge pas). */
export interface TabOwner {
  projectKey: string;
  /** Hubs dont elle est membre. */
  hubIds: string[];
}

export type ViewAction =
  /** Affiche une vue (barre latérale, palette…) : recherche et onglet quittés. */
  | { type: "show"; selection: Selection }
  /** Sélection seule (choix par défaut au démarrage). */
  | { type: "select"; selection: Selection }
  /** Le projet a disparu (oublié, archivé) : plus sélectionné. */
  | { type: "deselectProject"; key: string }
  | { type: "openSearch" }
  | { type: "closeSearch" }
  /** Affiche un onglet, ou la vue sélectionnée (`id` null, « Projets ») ; `owner` : conversation de l'onglet affiché ensuite, ou quitté. */
  | { type: "tab"; id: string | null; owner: TabOwner | null }
  /** Onglet fermé : s'il était affiché, `next` le remplace (null : la vue sélectionnée). */
  | { type: "tabClosed"; id: string; next?: string | null }
  /** Résultat ouvert : dans son onglet (`inTab`), sinon dans son projet ou les archives. */
  | { type: "reveal"; focus: SearchFocus; inTab: boolean; owner: TabOwner | null };

export const initialView: View = { selection: null, searchOpen: false, focus: null, activeTab: null };

/** Sélection qui suit la conversation affichée (voir l'en-tête). */
function follow(sel: Selection, owner: TabOwner | null): Selection {
  if (!owner) return sel;
  if ((sel?.kind === "project" || sel?.kind === "chantier") && sel.key === owner.projectKey) return sel;
  if (sel?.kind === "hub" && owner.hubIds.includes(sel.id)) return sel;
  return { kind: "project", key: owner.projectKey };
}

export function viewReducer(v: View, a: ViewAction): View {
  switch (a.type) {
    case "show":
      return { selection: a.selection, searchOpen: false, focus: null, activeTab: null };
    case "select":
      return { ...v, selection: a.selection };
    case "deselectProject":
      return v.selection?.kind === "project" && v.selection.key === a.key ? { ...v, selection: null } : v;
    case "openSearch":
      return { ...v, searchOpen: true, focus: null, activeTab: null };
    case "closeSearch":
      return v.searchOpen ? { ...v, searchOpen: false } : v;
    case "tab":
      return { ...v, selection: follow(v.selection, a.owner), searchOpen: false, activeTab: a.id };
    case "tabClosed":
      return v.activeTab === a.id ? { ...v, activeTab: a.next ?? null } : v;
    case "reveal":
      if (a.inTab) return viewReducer({ ...v, focus: a.focus }, { type: "tab", id: a.focus.sessionId, owner: a.owner });
      return {
        selection: a.focus.archived ? { kind: "archives" } : { kind: "project", key: a.focus.projectKey },
        searchOpen: false,
        focus: a.focus,
        activeTab: null,
      };
  }
}

/**
 * Sélection affichée : une vue Chantier sans le module laisse place à son projet, un hub
 * supprimé ou archivé n'est plus affiché, ni les tâches planifiées sans leur module.
 */
export function shownSelection(sel: Selection, boardEnabled: boolean, hubIds: ReadonlySet<string>, tasksEnabled: boolean): Selection {
  if (sel?.kind === "chantier" && !boardEnabled) return { kind: "project", key: sel.key };
  if (sel?.kind === "hub" && !hubIds.has(sel.id)) return null;
  if (sel?.kind === "scheduledTasks" && !tasksEnabled) return null;
  return sel;
}

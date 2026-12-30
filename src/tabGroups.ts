// Groupes d'onglets de la barre des conversations ouvertes (réglage « Regrouper les onglets »).
// Fonctions pures : rangement des onglets par groupe et déplacement d'un groupe entier.

/** Groupe d'un onglet : le hub de la conversation, sinon son projet. */
export interface TabGroup {
  /** Clé stable (`hub:<id>` ou `project:<clé>`). */
  key: string;
  kind: "hub" | "project";
  name: string;
  color: string | null;
}

/** Onglets rangés par groupe, les groupes dans l'ordre de leur premier onglet. */
export function groupTabs<T extends { group?: TabGroup }>(tabs: T[]): { group: TabGroup; tabs: T[] }[] {
  const groups = new Map<string, { group: TabGroup; tabs: T[] }>();
  for (const t of tabs) {
    if (!t.group) continue;
    const g = groups.get(t.group.key);
    if (g) g.tabs.push(t);
    else groups.set(t.group.key, { group: t.group, tabs: [t] });
  }
  return [...groups.values()];
}

/**
 * Onglets réordonnés pour que le groupe `from` prenne la place du groupe `to` (les groupes
 * entre les deux se décalent d'un cran). Les onglets d'un même groupe restent dans leur ordre.
 * Clé inconnue ou identique : onglets inchangés.
 */
export function moveGroup<T extends { group?: TabGroup }>(tabs: T[], from: string, to: string): T[] {
  const groups = groupTabs(tabs);
  const i = groups.findIndex((g) => g.group.key === from);
  const j = groups.findIndex((g) => g.group.key === to);
  if (i < 0 || j < 0 || i === j) return tabs;
  const [moved] = groups.splice(i, 1);
  groups.splice(j, 0, moved);
  return groups.flatMap((g) => g.tabs);
}

/** `list` rangée dans l'ordre des identifiants `order` (ceux qui n'y sont pas à la fin). */
export function sortBySessionOrder<T extends { sessionId: string }>(list: T[], order: string[]): T[] {
  const rank = (id: string) => (order.includes(id) ? order.indexOf(id) : order.length);
  return [...list].sort((a, b) => rank(a.sessionId) - rank(b.sessionId));
}

/** Onglets dans l'ordre affiché par la barre : rangés par groupe quand ils en ont tous un. */
export function shownOrder<T extends { group?: TabGroup }>(tabs: T[]): T[] {
  return tabs.every((t) => t.group) ? groupTabs(tabs).flatMap((g) => g.tabs) : tabs;
}

/**
 * Onglets sans ceux que retient `isRemoved`, dans l'ordre affiché par la barre : regroupés, les onglets sont d'abord
 * rangés par groupe. Sans ça, fermer le premier onglet d'un groupe dont un autre onglet est
 * plus loin dans la liste ferait passer ce groupe derrière ses voisins.
 */
export function removeTab<T extends { group?: TabGroup }>(tabs: T[], isRemoved: (t: T) => boolean): T[] {
  return shownOrder(tabs).filter((t) => !isRemoved(t));
}

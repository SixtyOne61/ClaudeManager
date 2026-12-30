// Onglets rouverts au démarrage (réglage « Affichage », activé par défaut) : liste ordonnée des
// conversations ouvertes et onglet affiché, gardés dans le localStorage à chaque changement.
//
// - App redémarrée : aucun terminal ne tourne. Les onglets reviennent en veille (`restored`) ;
//   `claude --resume` n'est lancé qu'à leur affichage, par TerminalView. Une conversation sans
//   fichier ni message, archivée, supprimée ou dont le dossier a disparu est ignorée.
// - Page rechargée : un terminal qui tourne encore retrouve son onglet, même réglage coupé ou
//   conversation encore sans fichier.
// - `noteTabsReleased`, avant de quitter : l'heure où l'app ferme ses terminaux, pour que leurs
//   dernières écritures ne passent pas pour celles d'un autre programme (« ouverte ailleurs »).

import type { ProjectInfo, SessionInfo } from "./api";
import type { OpenTerminal } from "./components/TerminalTabs";
import { readPref, savePref } from "./prefs";
import { isTerminalRunning } from "./pty";

const STORE_KEY = "openTabs";

interface SavedTab {
  sessionId: string;
  cwd: string;
  title: string;
  isNew?: boolean;
  /** Moment où l'app a fermé son terminal en quittant. */
  releasedAt?: number;
}

export interface SavedTabs {
  tabs: SavedTab[];
  /** Onglet affiché (null : la vue principale). */
  active: string | null;
}

export function loadTabs(): SavedTabs {
  try {
    const raw = JSON.parse(readPref(STORE_KEY) ?? "null");
    const tabs = (raw?.tabs as SavedTab[]).filter((x) => typeof x?.sessionId === "string" && typeof x.cwd === "string" && typeof x.title === "string");
    return { tabs, active: typeof raw.active === "string" ? raw.active : null };
  } catch {
    return { tabs: [], active: null };
  }
}

const store = (saved: SavedTabs) => savePref(STORE_KEY, JSON.stringify(saved));

export function saveTabs(terminals: OpenTerminal[], active: string | null) {
  store({ tabs: terminals.map(({ sessionId, cwd, title, isNew }) => ({ sessionId, cwd, title, isNew })), active });
}

/** À appeler juste avant de quitter l'app. */
export function noteTabsReleased() {
  const { tabs, active } = loadTabs();
  const now = Date.now();
  store({ tabs: tabs.map((x) => (isTerminalRunning(x.sessionId) ? { ...x, releasedAt: now } : x)), active });
}

interface RestoreContext {
  /** Réglage « Rouvrir les onglets au démarrage ». */
  enabled: boolean;
  /** Conversation et son projet (null : archivée ou disparue). */
  find: (sessionId: string) => { s: SessionInfo; p: ProjectInfo } | null;
  isRunning: (sessionId: string) => boolean;
}

/** Onglets à rouvrir, dans l'ordre, et celui à afficher (null s'il n'est pas rouvert). */
export function restoreTabs(saved: SavedTabs, { enabled, find, isRunning }: RestoreContext) {
  const tabs: OpenTerminal[] = [];
  const releasedAt = new Map<string, number>();
  for (const { sessionId, cwd, title, isNew, releasedAt: at } of saved.tabs) {
    if (tabs.some((x) => x.sessionId === sessionId)) continue;
    if (isRunning(sessionId)) {
      tabs.push({ sessionId, cwd, title, isNew });
      continue;
    }
    const found = enabled ? find(sessionId) : null;
    if (!found || found.s.messageCount === 0) continue;
    const { s, p } = found;
    const dir = s.cwd ?? p.path;
    if (!dir || !(s.worktree ? s.worktree.exists : p.exists)) continue;
    tabs.push({ sessionId, cwd: dir, title: s.title, restored: true });
    if (at) releasedAt.set(sessionId, at);
  }
  const active = tabs.some((x) => x.sessionId === saved.active) ? saved.active : null;
  return { tabs, active, releasedAt };
}

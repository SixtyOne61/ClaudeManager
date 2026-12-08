// Lien ticket ↔ conversation du Chantier (voir .scratch/chantier/spec.md, « Lien ticket ↔
// conversation ») : calculs purs. La liste des conversations lancées pour un ticket est
// stockée dans `ProjectPrefs.chantier.conversations` (chemin relatif du ticket → identifiants,
// de la plus ancienne à la dernière). L'interface l'ajoute au lancement (`linkConversation`) ;
// le backend y met la suite d'un hand off à la place de la parente et retire les conversations
// supprimées ou mises à la Corbeille (voir src-tauri/src/chantier.rs).

import type { Config, Lot } from "../../api";

const EMPTY: string[] = [];

/** Conversations lancées pour ce ticket, de la plus ancienne à la dernière. */
export function ticketConversations(cfg: Config | null, projectKey: string, ticketPath: string): string[] {
  return cfg?.projects[projectKey]?.chantier?.conversations?.[ticketPath] ?? EMPTY;
}

/** Ajoute `sessionId` en dernière conversation du ticket (déplacée en fin si elle y était déjà). */
export function linkConversation(cfg: Config, projectKey: string, ticketPath: string, sessionId: string): Config {
  const prefs = cfg.projects[projectKey] ?? {};
  const board = prefs.chantier ?? {};
  const list = [...ticketConversations(cfg, projectKey, ticketPath).filter((id) => id !== sessionId), sessionId];
  return {
    ...cfg,
    projects: { ...cfg.projects, [projectKey]: { ...prefs, chantier: { ...board, conversations: { ...board.conversations, [ticketPath]: list } } } },
  };
}

/**
 * Un ticket encore *À faire* dont la dernière conversation est *en cours* ou *action requise*
 * (`isLive`) passe dans le groupe *En cours*, même si sa ligne `Status:` n'a pas encore changé.
 * Un ticket fait ou `wontfix` reste où son fichier le met. Renvoie les lots inchangés si rien
 * ne bouge.
 */
export function withLiveConversations(lots: Lot[], latestOf: (ticketPath: string) => string | undefined, isLive: (sessionId: string) => boolean): Lot[] {
  let changed = false;
  const next = lots.map((lot) => {
    if (!lot.tickets.some((tk) => tk.group === "todo" && isLiveTicket(tk.path))) return lot;
    changed = true;
    return { ...lot, tickets: lot.tickets.map((tk) => (tk.group === "todo" && isLiveTicket(tk.path) ? { ...tk, group: "inProgress" as const } : tk)) };
  });
  return changed ? next : lots;

  function isLiveTicket(path: string) {
    const id = latestOf(path);
    return !!id && isLive(id);
  }
}

/** Retire `sessionId` des liens du Chantier (nouvelle conversation fermée sans message). */
export function unlinkConversation(cfg: Config, sessionId: string): Config {
  let changed = false;
  const projects = { ...cfg.projects };
  for (const [key, prefs] of Object.entries(cfg.projects)) {
    const links = prefs?.chantier?.conversations;
    if (!links || !Object.values(links).some((ids) => ids.includes(sessionId))) continue;
    changed = true;
    const kept = Object.fromEntries(
      Object.entries(links)
        .map(([ticket, ids]) => [ticket, ids.filter((id) => id !== sessionId)] as const)
        .filter(([, ids]) => ids.length > 0),
    );
    projects[key] = { ...prefs, chantier: { ...prefs.chantier, conversations: kept } };
  }
  return changed ? { ...cfg, projects } : cfg;
}

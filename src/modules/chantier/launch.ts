// Lancer un ticket du Chantier (voir .scratch/chantier/spec.md, « Lancer un ticket ») : calculs
// purs. Un ticket lancé devient un futur prompt (`PendingPrompt`) qui porte le premier message
// tiré du modèle, le nom de la conversation et le ticket d'origine ; il suit ensuite le même
// chemin qu'un futur prompt de la liste (`launchPendingPrompt` dans App.tsx). Son lancement
// range la conversation dans la section du lot (`lotSection`).

import type { Config, Lot, PendingPrompt, Ticket } from "../../api";
import { addSection, DEFAULT_SECTION_ID, projectSections } from "../../sections";
import { newId } from "../../util";
import { ticketNumber } from "./board";

/** Variables du modèle du premier message. */
export interface TemplateVars {
  /** Chemin relatif du ticket. */
  ticket: string;
  /** Chemin relatif de la spec (dossier du lot s'il n'a pas de spec). */
  spec: string;
  /** Titre du ticket. */
  title: string;
  /** Titre du lot. */
  lot: string;
}

/** Remplace `{ticket}`, `{spec}`, `{title}` et `{lot}` ; toute autre accolade reste telle quelle. */
export function fillTemplate(template: string, vars: TemplateVars): string {
  return template.replace(/\{(ticket|spec|title|lot)\}/g, (_, key: keyof TemplateVars) => vars[key]);
}

export function templateVars(lot: Lot, ticket: Ticket): TemplateVars {
  return { ticket: ticket.path, spec: lot.spec ?? `.scratch/${lot.dir}`, title: ticket.title, lot: lot.title };
}

/** Nom de la conversation lancée pour un ticket : « 04 Lancer un ticket ». */
export const ticketConversationName = (ticket: Ticket) => `${ticketNumber(ticket.number)} ${ticket.title}`;

/** Identifiant du lancement direct d'un ticket (suivi « en cours » / erreur du bouton Lancer). */
export const ticketLaunchId = (projectKey: string, ticket: Ticket) => `chantier:${projectKey}:${ticket.path}`;

/**
 * Futur prompt d'un ticket : premier message tiré de `template`, nom de la conversation et
 * ticket d'origine. `id` : celui du lancement direct, sinon un nouvel identifiant (ajout à la liste).
 */
export function ticketPrompt(template: string, lot: Lot, ticket: Ticket, id: string = newId()): PendingPrompt {
  return {
    id,
    text: fillTemplate(template, templateVars(lot, ticket)),
    name: ticketConversationName(ticket),
    chantier: { lot: lot.dir, lotTitle: lot.title, ticket: ticket.path },
  };
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Section qui reçoit les conversations lancées depuis le lot `lotDir`. L'identifiant retenu
 * dans `ProjectPrefs.chantier.sections` l'emporte tant que la section existe (renommée ou
 * déplacée, elle reste la cible). Sinon (premier lancement, ou section supprimée) : une
 * section du même nom que le lot (titre ou dossier), à n'importe quelle profondeur, sinon une
 * nouvelle à la racine du projet. Renvoie la configuration (inchangée si rien à retenir).
 */
export function lotSection(cfg: Config, projectKey: string, lotDir: string, lotTitle: string): { config: Config; sectionId: string } {
  const sections = projectSections(cfg, projectKey).filter((s) => s.id !== DEFAULT_SECTION_ID);
  const stored = cfg.projects[projectKey]?.chantier?.sections?.[lotDir];
  if (stored && sections.some((s) => s.id === stored)) return { config: cfg, sectionId: stored };
  const named = sections.find((s) => sameName(s.name, lotTitle)) ?? sections.find((s) => sameName(s.name, lotDir));
  let config = cfg;
  let sectionId = named?.id;
  if (!sectionId) {
    config = addSection(cfg, projectKey, lotTitle.trim() || lotDir);
    const list = projectSections(config, projectKey);
    sectionId = list[list.length - 1].id;
  }
  const prefs = config.projects[projectKey] ?? {};
  const board = prefs.chantier ?? {};
  config = {
    ...config,
    projects: { ...config.projects, [projectKey]: { ...prefs, chantier: { ...board, sections: { ...board.sections, [lotDir]: sectionId } } } },
  };
  return { config, sectionId };
}

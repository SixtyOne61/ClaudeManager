// Vue Chantier : calculs purs sur les lots lus par `api.chantierRead` (voir
// .scratch/chantier/spec.md, « Vue Chantier ») — progression, état et ordre des lots, groupes
// de tickets.

import type { Lot, Ticket } from "../../api";

/** Avancement d'un lot : tickets faits sur le total, `wontfix` exclus des deux. */
export interface Progress {
  done: number;
  total: number;
}

export function lotProgress(lot: Lot): Progress {
  const counted = lot.tickets.filter((t) => t.group !== "wontfix");
  return { done: counted.filter((t) => t.group === "done").length, total: counted.length };
}

/**
 * État d'un lot pour l'ordre d'affichage : un ticket en cours, sinon non terminé, sinon
 * terminé (tous ses tickets faits ou `wontfix`). Un lot sans ticket n'est qu'une spec (spec
 * globale découpée ailleurs, ou pas encore découpée) : ni avancement ni groupes de tickets.
 */
export type LotState = "active" | "open" | "finished" | "spec";

export function lotState(lot: Lot): LotState {
  if (lot.tickets.length === 0) return "spec";
  if (lot.tickets.some((t) => t.group === "inProgress")) return "active";
  if (lot.tickets.every((t) => t.group === "done" || t.group === "wontfix")) return "finished";
  return "open";
}

const RANK: Record<LotState, number> = { active: 0, open: 1, finished: 2, spec: 3 };

/** Lots en cours, puis non terminés, puis terminés, puis specs seules ; ordre alphabétique du dossier dans chaque groupe. */
export function sortLots(lots: Lot[]): Lot[] {
  return [...lots].sort(
    (a, b) => RANK[lotState(a)] - RANK[lotState(b)] || a.dir.toLowerCase().localeCompare(b.dir.toLowerCase()),
  );
}

/** Tickets d'un lot en trois groupes, triés par numéro ; `wontfix` va avec les faits. */
export function ticketGroups(lot: Lot): { todo: Ticket[]; inProgress: Ticket[]; done: Ticket[] } {
  const sorted = [...lot.tickets].sort((a, b) => a.number - b.number);
  return {
    todo: sorted.filter((t) => t.group === "todo"),
    inProgress: sorted.filter((t) => t.group === "inProgress"),
    done: sorted.filter((t) => t.group === "done" || t.group === "wontfix"),
  };
}

/** Groupe de tickets d'un lot (clé de `ticketGroups`). */
export type GroupKey = "todo" | "inProgress" | "done";

/** Groupe déplié par défaut : tous sauf « Fait », qui ne l'est que dans un lot terminé. */
export function groupOpenByDefault(lot: Lot, group: GroupKey): boolean {
  return group !== "done" || lotState(lot) === "finished";
}

/** Numéro de ticket sur deux chiffres, comme dans le nom du fichier (« 02 »). */
export function ticketNumber(n: number): string {
  return String(n).padStart(2, "0");
}

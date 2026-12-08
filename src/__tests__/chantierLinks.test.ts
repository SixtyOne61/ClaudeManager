import { describe, expect, it } from "vitest";
import type { Config, Lot, Ticket } from "../api";
import { linkConversation, ticketConversations, unlinkConversation, withLiveConversations } from "../modules/chantier/links";

const P = "proj";
const T4 = ".scratch/chantier/issues/04-lancer.md";
const T5 = ".scratch/chantier/issues/05-lien.md";
const empty = (): Config => ({ projects: { [P]: { chantier: { sections: { chantier: "s1" } } } }, conversations: {}, modules: {} }) as unknown as Config;

const tk = (number: number, path: string, group: Ticket["group"]): Ticket => ({
  number,
  title: `T${number}`,
  path,
  status: null,
  unknownStatus: false,
  group,
  blockedBy: [],
  blocked: false,
});
const lot = (tickets: Ticket[]): Lot => ({ dir: "chantier", kind: "feature", title: "Chantier", spec: null, tickets });

describe("lien ticket ↔ conversation", () => {
  it("ajoute la conversation au lancement, garde l'historique et la section du lot", () => {
    let cfg = linkConversation(empty(), P, T4, "a");
    cfg = linkConversation(cfg, P, T4, "b");
    cfg = linkConversation(cfg, P, T5, "c");
    expect(ticketConversations(cfg, P, T4)).toEqual(["a", "b"]);
    expect(ticketConversations(cfg, P, T5)).toEqual(["c"]);
    expect(cfg.projects[P].chantier?.sections).toEqual({ chantier: "s1" });
    // Déjà liée : elle redevient la dernière, sans doublon.
    expect(ticketConversations(linkConversation(cfg, P, T4, "a"), P, T4)).toEqual(["b", "a"]);
  });

  it("projet ou ticket sans lien : liste vide", () => {
    expect(ticketConversations(empty(), P, T4)).toEqual([]);
    expect(ticketConversations(null, "autre", T4)).toEqual([]);
    expect(ticketConversations(linkConversation(empty(), "neuf", T4, "a"), "neuf", T4)).toEqual(["a"]);
  });

  it("une conversation fermée sans message quitte le lien", () => {
    let cfg = linkConversation(linkConversation(empty(), P, T4, "a"), P, T5, "b");
    cfg = unlinkConversation(cfg, "b");
    expect(cfg.projects[P].chantier?.conversations).toEqual({ [T4]: ["a"] });
    expect(unlinkConversation(cfg, "inconnue")).toBe(cfg);
  });

  it("dernière conversation en cours ou action requise : un ticket à faire passe En cours", () => {
    const lots = [lot([tk(4, T4, "todo"), tk(5, T5, "done"), tk(6, "x", "todo")])];
    const latest: Record<string, string> = { [T4]: "a", [T5]: "b" };
    const live = new Set(["a", "b"]);
    const shown = withLiveConversations(lots, (p) => latest[p], (id) => live.has(id));
    expect(shown[0].tickets.map((t) => t.group)).toEqual(["inProgress", "done", "todo"]);
    // Rien de vivant : mêmes lots.
    expect(withLiveConversations(lots, (p) => latest[p], () => false)).toBe(lots);
  });
});

import { describe, expect, it } from "vitest";
import type { Config, Lot, Section, Ticket } from "../api";
import { deleteSection, nestSection, projectSections, renameSection } from "../sections";
import { fillTemplate, lotSection, templateVars, ticketConversationName, ticketPrompt } from "../modules/chantier/launch";
import { DEFAULT_TEMPLATE, chantierTemplate, setChantierTemplate } from "../modules/chantier/settings";
import { addPendingPrompt, removePendingPrompt } from "../pendingPrompts";

const P = "proj";
const sec = (id: string, patch: Partial<Section> = {}): Section => ({ id, name: id, color: null, conversationIds: [], collapsed: false, ...patch });
const cfgWith = (sections: Section[]): Config => ({ projects: { [P]: { sections } }, conversations: {}, modules: { chantier: { enabled: false } } }) as unknown as Config;
const find = (cfg: Config, id: string) => projectSections(cfg, P).find((s) => s.id === id);

const ticket: Ticket = {
  number: 4,
  title: "Lancer un ticket",
  path: ".scratch/chantier/issues/04-lancer-un-ticket.md",
  status: "ready-for-agent",
  unknownStatus: false,
  group: "todo",
  blockedBy: [2],
  blocked: false,
};
const lot: Lot = { dir: "chantier", kind: "feature", title: "Chantier", spec: ".scratch/chantier/spec.md", tickets: [ticket] };

describe("modèle du premier message", () => {
  it("remplit les quatre variables et laisse les autres accolades", () => {
    const text = fillTemplate("{ticket} | {spec} | {title} | {lot} | {autre} | {ticket}", templateVars(lot, ticket));
    expect(text).toBe(".scratch/chantier/issues/04-lancer-un-ticket.md | .scratch/chantier/spec.md | Lancer un ticket | Chantier | {autre} | .scratch/chantier/issues/04-lancer-un-ticket.md");
  });
  it("lot sans spec : son dossier", () => {
    expect(templateVars({ ...lot, spec: null }, ticket).spec).toBe(".scratch/chantier");
  });
  it("modèle par défaut de la spec", () => {
    expect(fillTemplate(DEFAULT_TEMPLATE, templateVars(lot, ticket))).toBe(
      "Traite le ticket `.scratch/chantier/issues/04-lancer-un-ticket.md` (spec : `.scratch/chantier/spec.md`). Passe sa ligne `Status:` à `claimed` en commençant et à `done` quand il est fini (cette ligne ne contient que la valeur).",
    );
  });
  it("réglage : modèle personnalisé, retour au défaut", () => {
    const cfg = cfgWith([]);
    expect(chantierTemplate(cfg)).toBe(DEFAULT_TEMPLATE);
    const custom = setChantierTemplate(cfg, "  Fais {ticket}  ");
    expect(chantierTemplate(custom)).toBe("Fais {ticket}");
    expect(setChantierTemplate(custom, DEFAULT_TEMPLATE).modules.chantier.template).toBeNull();
    expect(setChantierTemplate(custom, "  ").modules.chantier.template).toBeNull();
    expect(chantierTemplate(setChantierTemplate(custom, null))).toBe(DEFAULT_TEMPLATE);
  });
  it("prompt du ticket : texte, nom de la conversation, ticket d'origine", () => {
    const p = ticketPrompt("Fais {ticket}", lot, ticket, "id1");
    expect(p).toEqual({
      id: "id1",
      text: "Fais .scratch/chantier/issues/04-lancer-un-ticket.md",
      name: "04 Lancer un ticket",
      chantier: { lot: "chantier", lotTitle: "Chantier", ticket: ticket.path },
    });
    expect(ticketConversationName(ticket)).toBe("04 Lancer un ticket");
  });
  it("futur prompt d'un ticket : ajouté avec son nom ; retirer un prompt hors liste ne change rien", () => {
    const p = ticketPrompt("Fais {ticket}", lot, ticket);
    const cfg = addPendingPrompt(cfgWith([]), P, p.text, { name: p.name, chantier: p.chantier });
    const added = cfg.projects[P].pendingPrompts![0];
    expect(added.name).toBe("04 Lancer un ticket");
    expect(added.chantier?.lot).toBe("chantier");
    expect(removePendingPrompt(cfg, P, "absent")).toBe(cfg);
  });
});

describe("lotSection : section d'un lot", () => {
  it("première fois sans section : créée à la racine avec le titre du lot, retenue", () => {
    const { config, sectionId } = lotSection(cfgWith([sec("a")]), P, "chantier", "Chantier");
    const s = find(config, sectionId)!;
    expect(s.name).toBe("Chantier");
    expect(s.parentId ?? null).toBeNull();
    expect(config.projects[P].chantier?.sections).toEqual({ chantier: sectionId });
    // Deuxième lancement : même section, configuration inchangée.
    const again = lotSection(config, P, "chantier", "Chantier");
    expect(again.sectionId).toBe(sectionId);
    expect(again.config).toBe(config);
  });
  it("section du même nom en sous-section : réutilisée", () => {
    const cfg = cfgWith([sec("parent"), sec("sub", { name: "chantier ", parentId: "parent" })]);
    const { config, sectionId } = lotSection(cfg, P, "chantier", "Chantier");
    expect(sectionId).toBe("sub");
    expect(projectSections(config, P)).toHaveLength(projectSections(cfg, P).length);
    expect(config.projects[P].chantier?.sections?.chantier).toBe("sub");
  });
  it("section retenue renommée ou déplacée : reste la cible", () => {
    const first = lotSection(cfgWith([sec("autre")]), P, "chantier", "Chantier");
    let cfg = renameSection(first.config, P, first.sectionId, "Renommée");
    cfg = nestSection(cfg, P, first.sectionId, "autre");
    expect(find(cfg, first.sectionId)?.parentId).toBe("autre");
    const again = lotSection(cfg, P, "chantier", "Chantier");
    expect(again.sectionId).toBe(first.sectionId);
    expect(projectSections(again.config, P).filter((s) => s.name === "Chantier")).toHaveLength(0);
  });
  it("section retenue supprimée : recréée et retenue", () => {
    const first = lotSection(cfgWith([]), P, "chantier", "Chantier");
    const cfg = deleteSection(first.config, P, first.sectionId);
    const again = lotSection(cfg, P, "chantier", "Chantier");
    expect(again.sectionId).not.toBe(first.sectionId);
    expect(find(again.config, again.sectionId)?.name).toBe("Chantier");
    expect(again.config.projects[P].chantier?.sections?.chantier).toBe(again.sectionId);
  });
  it("la section par défaut n'est jamais prise, même si elle porte le nom du lot", () => {
    const { sectionId } = lotSection(cfgWith([sec("default", { name: "Chantier" })]), P, "chantier", "Chantier");
    expect(sectionId).not.toBe("default");
  });
});

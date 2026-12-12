import { describe, expect, it } from "vitest";
import {
  agentFormOf,
  formFields,
  formModel,
  modelChoiceOf,
  newAgentForm,
  sortAgentsForEditor,
  takenNames,
  validAgentName,
  validateAgentForm,
  type AgentForm,
} from "../modules/review/agentForm";
import type { ReviewerAgent } from "../api";

const form = (extra: Partial<AgentForm> = {}): AgentForm => ({
  location: "project",
  name: "securite",
  description: "Relit la sécurité",
  modelChoice: "inherit",
  customModel: "",
  prompt: "Tu relis.",
  ...extra,
});

const agent = (name: string, location: ReviewerAgent["location"], path = `${location}/${name}.md`): ReviewerAgent => ({
  name,
  description: "",
  model: null,
  location,
  path,
  masked: false,
  error: null,
});

describe("newAgentForm", () => {
  it("pré-remplit le prompt avec le pitch de base des réglages", () => {
    const f = newAgentForm("personal", "Mon pitch\n", "Défaut");
    expect(f.prompt).toBe("Mon pitch");
    expect(f.location).toBe("personal");
    expect(f.modelChoice).toBe("inherit");
    expect(f.name).toBe("");
  });

  it("prend le pitch par défaut sans pitch réglé", () => {
    expect(newAgentForm("project", null, "Défaut").prompt).toBe("Défaut");
    expect(newAgentForm("project", "  ", "Défaut").prompt).toBe("Défaut");
  });
});

describe("modèle", () => {
  it("« Hérité » → pas de modèle", () => {
    expect(formModel({ modelChoice: "inherit", customModel: "opus" })).toBeNull();
    expect(formFields(form()).model).toBeNull();
  });

  it("alias et nom libre", () => {
    expect(formModel({ modelChoice: "sonnet", customModel: "" })).toBe("sonnet");
    expect(formModel({ modelChoice: "other", customModel: " claude-opus-5-5 " })).toBe("claude-opus-5-5");
  });

  it("relit le modèle d'un agent", () => {
    expect(modelChoiceOf(null)).toEqual({ modelChoice: "inherit", customModel: "" });
    expect(modelChoiceOf("haiku")).toEqual({ modelChoice: "haiku", customModel: "" });
    expect(modelChoiceOf("claude-sonnet-5-5")).toEqual({ modelChoice: "other", customModel: "claude-sonnet-5-5" });
  });

  it("aller-retour champs → formulaire → champs", () => {
    const fields = { name: "perfs", description: "Perfs", model: "claude-x", prompt: "Corps\n\nsuite" };
    expect(formFields(agentFormOf("personal", fields))).toEqual(fields);
  });
});

describe("validateAgentForm", () => {
  it("accepte un formulaire complet", () => {
    expect(validateAgentForm(form(), [], true)).toEqual({});
  });

  it("nom vide, invalide ou déjà pris", () => {
    expect(validateAgentForm(form({ name: " " }), [], true).name).toBe("review.agents.errorNameEmpty");
    expect(validateAgentForm(form({ name: "Securite" }), [], true).name).toBe("review.agents.errorNameInvalid");
    expect(validateAgentForm(form({ name: "-x" }), [], true).name).toBe("review.agents.errorNameInvalid");
    expect(validateAgentForm(form({ name: "sécurité" }), [], true).name).toBe("review.agents.errorNameInvalid");
    expect(validateAgentForm(form(), ["securite"], true).name).toBe("review.agents.errorNameTaken");
  });

  it("description obligatoire", () => {
    expect(validateAgentForm(form({ description: "  " }), [], true).description).toBe("review.agents.errorDescriptionEmpty");
  });

  it("modèle libre vide", () => {
    expect(validateAgentForm(form({ modelChoice: "other", customModel: " " }), [], true).model).toBe("review.agents.errorModelEmpty");
  });

  it("agent du projet sans projet choisi", () => {
    expect(validateAgentForm(form(), [], false).location).toBe("review.agents.errorNoProject");
    expect(validateAgentForm(form({ location: "personal" }), [], false)).toEqual({});
  });

  it("validAgentName suit la règle du backend", () => {
    expect(validAgentName("a-1")).toBe(true);
    expect(validAgentName("")).toBe(false);
    expect(validAgentName("a b")).toBe(false);
    expect(validAgentName("a_b")).toBe(false);
  });
});

describe("liste", () => {
  it("noms pris : même emplacement, sauf le fichier modifié", () => {
    const list = [agent("a", "personal"), agent("b", "project"), agent("c", "project")];
    expect(takenNames(list, "project", null)).toEqual(["b", "c"]);
    expect(takenNames(list, "project", "project/b.md")).toEqual(["c"]);
  });

  it("personnels puis projet, par nom", () => {
    const list = [agent("z", "project"), agent("b", "personal"), agent("a", "project"), agent("a", "personal")];
    expect(sortAgentsForEditor(list).map((a) => `${a.location}:${a.name}`)).toEqual(["personal:a", "personal:b", "project:a", "project:z"]);
  });
});

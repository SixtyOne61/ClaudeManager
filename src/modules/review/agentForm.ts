// Logique du formulaire de l'éditeur des reviewers spécialisés (onglet Review des réglages, voir
// .scratch/reviewers-specialises/spec.md) : champs affichés, validation avant l'enregistrement,
// conversion vers les champs du fichier d'agent. Le backend refait la validation
// (src-tauri/src/review/agents.rs) et vérifie en plus le disque (nom déjà pris, conflit).

import type { ReviewerAgent, ReviewerAgentFields } from "../../api";
import { REVIEW_MODEL_ALIASES } from "./settings";

/** Choix du modèle : hérité des réglages Review (pas de ligne `model:`), un alias, ou libre. */
export type ModelChoice = "inherit" | "opus" | "sonnet" | "haiku" | "other";

export interface AgentForm {
  location: ReviewerAgent["location"];
  name: string;
  description: string;
  modelChoice: ModelChoice;
  /** Nom de modèle saisi quand `modelChoice` vaut « other ». */
  customModel: string;
  prompt: string;
}

/** Erreurs par champ (clés de traduction), vides si le formulaire peut être enregistré. */
export interface AgentFormErrors {
  name?: "review.agents.errorNameEmpty" | "review.agents.errorNameInvalid" | "review.agents.errorNameTaken";
  description?: "review.agents.errorDescriptionEmpty";
  model?: "review.agents.errorModelEmpty";
  location?: "review.agents.errorNoProject";
}

/** Nom d'agent valide : minuscules, chiffres et tirets, sans tiret au début (comme le backend). */
export function validAgentName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]*$/.test(name);
}

/** Choix du sélecteur pour le `model:` d'un agent (null : hérité). */
export function modelChoiceOf(model: string | null): { modelChoice: ModelChoice; customModel: string } {
  const m = (model ?? "").trim();
  if (!m) return { modelChoice: "inherit", customModel: "" };
  if ((REVIEW_MODEL_ALIASES as string[]).includes(m)) return { modelChoice: m as ModelChoice, customModel: "" };
  return { modelChoice: "other", customModel: m };
}

/** `model:` à écrire : null pour « Hérité des réglages Review » (aucune ligne `model:`). */
export function formModel(form: Pick<AgentForm, "modelChoice" | "customModel">): string | null {
  if (form.modelChoice === "inherit") return null;
  if (form.modelChoice === "other") return form.customModel.trim() || null;
  return form.modelChoice;
}

/** Nouveau reviewer : prompt pré-rempli avec le pitch de base (celui des réglages, sinon le défaut). */
export function newAgentForm(location: AgentForm["location"], basePitch: string | null, defaultPitch: string): AgentForm {
  const pitch = basePitch?.trim() ? basePitch : defaultPitch;
  return { location, name: "", description: "", modelChoice: "inherit", customModel: "", prompt: pitch.trim() };
}

/** Formulaire d'un reviewer existant, à partir de ses champs lus sur le disque. */
export function agentFormOf(location: AgentForm["location"], fields: ReviewerAgentFields): AgentForm {
  return { location, name: fields.name, description: fields.description, ...modelChoiceOf(fields.model), prompt: fields.prompt };
}

/** Champs envoyés au backend (nom et description sans espaces autour). */
export function formFields(form: AgentForm): ReviewerAgentFields {
  return { name: form.name.trim(), description: form.description.trim(), model: formModel(form), prompt: form.prompt };
}

/**
 * Erreurs du formulaire. `taken` : noms des autres reviewers du même emplacement (le reviewer
 * modifié exclu) ; `hasProject` : un projet est choisi (requis pour créer un agent du projet).
 */
export function validateAgentForm(form: AgentForm, taken: string[], hasProject: boolean): AgentFormErrors {
  const errors: AgentFormErrors = {};
  const name = form.name.trim();
  if (!name) errors.name = "review.agents.errorNameEmpty";
  else if (!validAgentName(name)) errors.name = "review.agents.errorNameInvalid";
  else if (taken.includes(name)) errors.name = "review.agents.errorNameTaken";
  if (!form.description.trim()) errors.description = "review.agents.errorDescriptionEmpty";
  if (form.modelChoice === "other" && !form.customModel.trim()) errors.model = "review.agents.errorModelEmpty";
  if (form.location === "project" && !hasProject) errors.location = "review.agents.errorNoProject";
  return errors;
}

/** Noms déjà pris dans l'emplacement du formulaire, hors le fichier modifié (`editingPath`). */
export function takenNames(agents: ReviewerAgent[], location: AgentForm["location"], editingPath: string | null): string[] {
  return agents.filter((a) => a.location === location && a.path !== editingPath).map((a) => a.name);
}

/** Liste de l'éditeur : agents personnels, puis ceux du projet, chacun par nom. */
export function sortAgentsForEditor(agents: ReviewerAgent[]): ReviewerAgent[] {
  const rank = (a: ReviewerAgent) => (a.location === "personal" ? 0 : 1);
  return [...agents].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

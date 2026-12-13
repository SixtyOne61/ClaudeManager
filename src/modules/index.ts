// Modules de l'app (voir GLOSSARY.md, « Module ») : fonctionnalités isolées dans leur propre
// dossier (src/modules/<id>/), activées ou désactivées dans l'onglet Modules des réglages.
// Les réglages d'un module n'apparaissent que s'il est activé ; ils sont conservés quand on le
// désactive.

import type { ComponentType } from "react";
import type { Config, ProjectInfo } from "../api";
import type { MessageKey } from "../i18n";
import { ReviewSettingsPanel, type ReviewersFocus } from "./review/ReviewSettings";
import { SkillsSettingsPanel } from "./skills/SkillsSettings";
import { ChantierSettingsPanel } from "./chantier/ChantierSettings";
import { reviewEnabled, setReviewEnabled } from "./review/settings";
import { setSkillsEnabled, skillsEnabled } from "./skills/settings";
import { chantierEnabled, setChantierEnabled } from "./chantier/settings";

export type ModuleId = "review" | "skills" | "chantier";

interface ModuleInfo {
  id: ModuleId;
  labelKey: MessageKey;
  descriptionKey: MessageKey;
  enabled: (cfg: Config | null) => boolean;
  setEnabled: (cfg: Config, enabled: boolean) => Config;
  /** Onglet du module dans les réglages. */
  SettingsPanel: ComponentType<ModuleSettingsProps>;
}

export interface ModuleSettingsProps {
  config: Config;
  projects: ProjectInfo[];
  onChange: (change: (c: Config) => Config) => void;
  reviewers?: ReviewersFocus;
}

export const MODULES: ModuleInfo[] = [
  {
    id: "review",
    labelKey: "review.module.label",
    descriptionKey: "review.module.description",
    enabled: reviewEnabled,
    setEnabled: setReviewEnabled,
    SettingsPanel: ReviewSettingsPanel,
  },
  {
    id: "skills",
    labelKey: "skills.module.label",
    descriptionKey: "skills.module.description",
    enabled: skillsEnabled,
    setEnabled: setSkillsEnabled,
    SettingsPanel: SkillsSettingsPanel,
  },
  {
    id: "chantier",
    labelKey: "chantier.module.label",
    descriptionKey: "chantier.module.description",
    enabled: chantierEnabled,
    setEnabled: setChantierEnabled,
    SettingsPanel: ChantierSettingsPanel,
  },
];

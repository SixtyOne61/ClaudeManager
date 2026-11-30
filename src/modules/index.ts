// Modules de l'app (voir GLOSSARY.md, « Module ») : fonctionnalités isolées dans leur propre
// dossier (src/modules/<id>/), activées ou désactivées dans l'onglet Modules des réglages.
// Les réglages d'un module n'apparaissent que s'il est activé ; ils sont conservés quand on le
// désactive.

import type { Config } from "../api";
import type { MessageKey } from "../i18n";
import { reviewEnabled, setReviewEnabled } from "./review/settings";

export interface ModuleInfo {
  id: "review";
  labelKey: MessageKey;
  descriptionKey: MessageKey;
  enabled: (cfg: Config | null) => boolean;
  setEnabled: (cfg: Config, enabled: boolean) => Config;
}

export const MODULES: ModuleInfo[] = [
  {
    id: "review",
    labelKey: "review.module.label",
    descriptionKey: "review.module.description",
    enabled: reviewEnabled,
    setEnabled: setReviewEnabled,
  },
];

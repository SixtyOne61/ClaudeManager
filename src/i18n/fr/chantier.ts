// Textes : chantier — module Chantier (voir src/modules/chantier/ et .scratch/chantier/spec.md ;
// src/i18n/index.ts pour le format).

export default {
  "chantier.module.label": "Chantier",
  "chantier.module.description": "Suivre l'avancement du travail découpé en tickets sous .scratch/ (spec et issues), et lancer un ticket en un clic. L'app lit les fichiers sans jamais les modifier : c'est Claude qui change les statuts.",
} as const satisfies Record<string, string>;

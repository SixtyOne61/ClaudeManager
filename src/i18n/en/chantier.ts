// Texts: chantier — Board module (see src/modules/chantier/ and .scratch/chantier/spec.md;
// src/i18n/index.ts for the format).

export default {
  "chantier.module.label": "Board",
  "chantier.module.description": "Track the progress of work split into tickets under .scratch/ (spec and issues), and start a ticket in one click. The app reads the files without ever changing them: Claude updates the statuses.",
} as const satisfies Record<string, string>;

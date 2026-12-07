// Textes : chantier — module Chantier (voir src/modules/chantier/ et .scratch/chantier/spec.md ;
// src/i18n/index.ts pour le format).

export default {
  "chantier.module.label": "Chantier",
  "chantier.module.description": "Suivre l'avancement du travail découpé en tickets sous .scratch/ (spec et issues), et lancer un ticket en un clic. L'app lit les fichiers sans jamais les modifier : c'est Claude qui change les statuts.",
  "chantier.view.title": "Chantier : {project}",
  "chantier.view.intro": "Avancement des tickets de .scratch/. Claude change les statuts ; la vue se contente de les lire.",
  "chantier.view.loading": "Lecture de .scratch/…",
  "chantier.view.empty": "Pas de chantier dans ce projet (aucun dossier sous .scratch/).",
  "chantier.view.backTo": "Revenir au chantier",
  "chantier.lot.phase": "Phase",
  "chantier.lot.progress": "{done}/{total} faits",
  "chantier.lot.openSpec": "Ouvrir la spec",
  "chantier.lot.noTickets": "Aucun ticket.",
  "chantier.group.todo": "À faire",
  "chantier.group.inProgress": "En cours",
  "chantier.group.done": "Fait",
  "chantier.ticket.blockedBy": "Bloqué par {numbers}",
  "chantier.entry.open": "Chantier",
  "chantier.entry.openHint": "Ouvrir la vue Chantier : avancement des tickets de .scratch/",
  "chantier.entry.palette": "Chantier : {project}",
} as const satisfies Record<string, string>;

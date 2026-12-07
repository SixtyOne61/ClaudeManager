// Texts: chantier — Board module (see src/modules/chantier/ and .scratch/chantier/spec.md;
// src/i18n/index.ts for the format).

export default {
  "chantier.module.label": "Board",
  "chantier.module.description": "Track the progress of work split into tickets under .scratch/ (spec and issues), and start a ticket in one click. The app reads the files without ever changing them: Claude updates the statuses.",
  "chantier.view.title": "Board: {project}",
  "chantier.view.intro": "Progress of the tickets in .scratch/. Claude updates the statuses; this view only reads them.",
  "chantier.view.loading": "Reading .scratch/…",
  "chantier.view.empty": "No board in this project (no folder under .scratch/).",
  "chantier.view.backTo": "Back to the board",
  "chantier.lot.phase": "Phase",
  "chantier.lot.progress": "{done}/{total} done",
  "chantier.lot.openSpec": "Open the spec",
  "chantier.lot.noTickets": "No tickets.",
  "chantier.group.todo": "To do",
  "chantier.group.inProgress": "In progress",
  "chantier.group.done": "Done",
  "chantier.ticket.blockedBy": "Blocked by {numbers}",
  "chantier.entry.open": "Board",
  "chantier.entry.openHint": "Open the Board view: progress of the tickets in .scratch/",
  "chantier.entry.palette": "Board: {project}",
} as const satisfies Record<string, string>;

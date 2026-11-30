// Textes : review — module Review (voir src/modules/review/ et .scratch/review/spec.md). Le
// pitch du reviewer et les messages envoyés aux conversations restent dans
// src-tauri/src/review/, non traduits.

export default {
  "review.module.label": "Review",
  "review.module.description": "Faire relire le code écrit par l'agent avant de le pousser : /review lance un reviewer qui en discute avec l'auteur, puis tu relis le diff, commentes et approuves (commit et push, ou submit p4).",
  "review.settings.title": "Review",
  "review.settings.help": "Le reviewer est une conversation en lecture seule lancée par /review. Son pitch de base vaut pour tous les projets ; chaque projet peut y ajouter ses propres consignes.",
  "review.settings.basePitch": "Pitch de base du reviewer",
  "review.settings.resetPitch": "Rétablir le défaut",
  "review.settings.maxIterationsBefore": "Au plus",
  "review.settings.maxIterationsAfter": "allers-retours entre le reviewer et l'auteur",
  "review.settings.maxIterationsHelp": "Au-delà, la fenêtre de diff s'ouvre avec les remarques encore ouvertes : c'est toi qui tranches.",
  "review.settings.model": "Modèle du reviewer",
  "review.settings.modelDefault": "celui de Claude Code par défaut",
  "review.settings.projectTitle": "Par projet",
  "review.settings.projectChoose": "Choisir un projet…",
  "review.settings.pitchAddition": "Ajout au pitch pour ce projet",
  "review.settings.pitchAdditionPlaceholder": "Conventions, pièges connus, ce qui compte dans ce projet…",
  "review.settings.projectModel": "Modèle du reviewer pour ce projet",
  "review.settings.projectModelDefault": "celui du réglage général",
  "review.settings.vcs": "Gestion de versions",
  "review.settings.vcsAuto": "Détection automatique",
  "review.settings.vcsGit": "git",
  "review.settings.vcsP4": "Perforce",
  "review.settings.vcsNone": "Aucune",
  "review.settings.vcsDetecting": "Détection…",
  "review.settings.vcsDetected": "Utilisé : {kind}.",
  "review.settings.vcsDetectedP4": "Utilisé : Perforce, workspace {client}.",
  "review.settings.vcsRedetect": "Redétecter",
} as const satisfies Record<string, string>;

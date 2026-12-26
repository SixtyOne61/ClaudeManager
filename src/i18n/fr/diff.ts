// Textes : diff — affichage commun aux fenêtres de review et de Changements (src/components/DiffView.tsx).

export default {
  "diff.modeLabel": "Affichage du diff",
  "diff.unified": "Unifié",
  "diff.split": "Côte à côte",
  "diff.refresh": "Rafraîchir",
  "diff.ignoreWs": "Ignorer les blancs",
  "diff.ignoreWsTitle": "Ignore les changements d'espaces, de tabulations, de fins de ligne et de lignes vides",
  "diff.wsOnly": "blancs uniquement",
  "diff.wsOnlyTitle": "Seuls des espaces, tabulations ou sauts de ligne ont changé dans ce fichier",
  "diff.wsOnlyHelp": "Seuls des blancs ont changé (désactive « Ignorer les blancs » pour les voir).",
  "diff.showFull": "Voir tout le fichier",
  "diff.showHunks": "Voir les changements seulement",
  "diff.files": "{count, plural, one {# fichier} other {# fichiers}}",
  "diff.binary": "binaire",
  "diff.openDiff": "Ouvrir le diff",
  "diff.openDiffTitle": "Ouvrir le diff de ce fichier avec l'outil externe configuré dans les réglages du projet",
  "diff.openingDiff": "Ouverture…",
  "diff.noChange": "Pas de modification de contenu.",
  "diff.modified": "modifié",
  "diff.added": "ajouté",
  "diff.deleted": "supprimé",
} as const satisfies Record<string, string>;

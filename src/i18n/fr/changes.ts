// Textes : changes — fenêtre Changements (src/components/ChangesWindow.tsx).

export default {
  "changes.menu": "Changements",
  "changes.palette": "Changements de « {title} »",
  "changes.windowTitle": "Changements : {title} — Claude Manager",
  "changes.heading": "Changements : {title}",
  "changes.loading": "Calcul des changements…",
  "changes.scope": "Étendue",
  "changes.scopeAll": "Toute la conversation",
  "changes.turn.noPrompt": "sans message",
  "changes.turn.running": "en cours",
  "changes.turn.none": "aucun changement",
  "changes.turn.unknown": "changements inconnus",
  "changes.turn.stats": "{count, plural, one {# fichier} other {# fichiers}} · +{added} −{removed}",
  "changes.uncertain": "Origine incertaine ({count})",
  "changes.uncertainHelp": "Les outils d'édition de la conversation n'ont pas touché ces fichiers. Ils ont été modifiés par l'agent avec une commande shell, par une autre conversation du même dossier, ou par toi.",
  "changes.binaryHelp": "Fichier binaire, ou trop gros : pas de diff.",
  "changes.binaryExternalHelp": "Fichier binaire, ou trop gros : son diff s'ouvre dans l'outil externe.",
  "changes.emptyAll": "Aucun changement : les fichiers sont comme au premier tour suivi de cette conversation.",
  "changes.emptyTurn": "Aucun fichier modifié pendant ce tour.",
  "changes.noTurn": "Changements inconnus : aucun tour de cette conversation n'a été suivi. L'app les suit à partir du prochain message envoyé, dans un dossier sous git. Les conversations de reviewer ne sont pas suivies.",
  "changes.gone": "Changements inconnus dans {path} : ce dossier, où la conversation a travaillé, a été supprimé.",
} as const satisfies Record<string, string>;

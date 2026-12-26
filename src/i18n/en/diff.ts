// Textes : diff — affichage commun aux fenêtres de review et de Changements (src/components/DiffView.tsx).

export default {
  "diff.modeLabel": "Diff view",
  "diff.unified": "Unified",
  "diff.split": "Side by side",
  "diff.refresh": "Refresh",
  "diff.ignoreWs": "Ignore whitespace",
  "diff.ignoreWsTitle": "Ignores changes in spaces, tabs, line endings and blank lines",
  "diff.wsOnly": "whitespace only",
  "diff.wsOnlyTitle": "Only spaces, tabs or line breaks changed in this file",
  "diff.wsOnlyHelp": "Only whitespace changed (turn off “Ignore whitespace” to see it).",
  "diff.showFull": "Show the whole file",
  "diff.showHunks": "Show changes only",
  "diff.files": "{count, plural, one {# file} other {# files}}",
  "diff.binary": "binary",
  "diff.openDiff": "Open diff",
  "diff.openDiffTitle": "Open this file's diff with the external tool configured in the project settings",
  "diff.openingDiff": "Opening…",
  "diff.noChange": "No content change.",
  "diff.modified": "modified",
  "diff.added": "added",
  "diff.deleted": "deleted",
} as const satisfies Record<string, string>;

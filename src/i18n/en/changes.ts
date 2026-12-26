// Textes : changes — fenêtre Changements (src/components/ChangesWindow.tsx).

export default {
  "changes.menu": "Changes",
  "changes.palette": "Changes in “{title}”",
  "changes.windowTitle": "Changes: {title} — Claude Manager",
  "changes.heading": "Changes: {title}",
  "changes.loading": "Computing changes…",
  "changes.scope": "Scope",
  "changes.scopeAll": "Whole conversation",
  "changes.turn.noPrompt": "no message",
  "changes.turn.running": "in progress",
  "changes.turn.none": "no changes",
  "changes.turn.unknown": "changes unknown",
  "changes.turn.stats": "{count, plural, one {# file} other {# files}} · +{added} −{removed}",
  "changes.uncertain": "Uncertain origin ({count})",
  "changes.uncertainHelp": "The conversation's editing tools did not touch these files. They were changed by the agent through a shell command, by another conversation in the same folder, or by you.",
  "changes.binaryHelp": "Binary or oversized file: no diff.",
  "changes.binaryExternalHelp": "Binary or oversized file: its diff opens in the external tool.",
  "changes.emptyAll": "No changes: the files are as they were at the first tracked turn of this conversation.",
  "changes.emptyTurn": "No files changed during this turn.",
  "changes.noTurn": "Changes unknown: no turn of this conversation was tracked. The app tracks them from the next message sent, in a folder under git. Reviewer conversations are not tracked.",
  "changes.gone": "Changes unknown in {path}: this folder, where the conversation worked, has been deleted.",
} as const satisfies Record<string, string>;

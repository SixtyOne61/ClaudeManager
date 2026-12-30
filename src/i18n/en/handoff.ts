// Texts: handoff (see src/i18n/index.ts for the format).
// The handoff summary instruction (DEFAULT_HANDOFF_PROMPT) is sent to the conversation:
// it stays in src/handoff.ts, untranslated.

export default {
  "handoff.blocker.running": "Hand off in progress…",
  "handoff.blocker.unavailable": "Available when the agent has finished its turn",
  "handoff.review.closeWarning": "A handoff summary is being reviewed: closing will cancel the hand off and lose your edits.",
  "handoff.failed.impossible": "Hand off failed: {error}",
  "handoff.failed.terminalClosed": "Hand off cancelled: the conversation's terminal was closed.",
  "handoff.failed.turnError": "Hand off cancelled: an error interrupted the writing of the handoff summary.",
  "handoff.failed.emptySummary": "Hand off cancelled: the agent's reply is empty, no conversation was created.",
} as const satisfies Record<string, string>;

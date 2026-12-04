// Texts: skills — Skills module (see src/modules/skills/): End
// (`/kill-and-check-skill`), end-of-conversation analysis and skill proposals (see
// src/i18n/index.ts for the format). The analysis question and the first message of the
// creation conversation are sent to conversations: they stay in
// src-tauri/src/skills.rs, untranslated.

export default {
  "skills.module.label": "Skills",
  "skills.module.description": "Spot what could become a skill: /kill-and-check-skill closes the conversation and asks it whether your request comes up often; when the same request comes up often enough, a 💡 icon suggests turning it into a skill.",
  "skills.command.description": "Close the conversation and check whether what you asked for could become a skill",
  "skills.analysing": "analyzing…",
  "skills.analysingTitle": "End-of-conversation analysis in progress: can a skill come out of it?",
  "skills.reminder": "Proposed skills",
  "skills.reminderTitle": "Some requests come up often: turn them into skills?",
  "skills.menu": "Proposed skills",
  "skills.dialog.title": "Proposed skills",
  "skills.dialog.help": "Requests spotted at the end of conversations closed with /kill-and-check-skill, over the last {days, plural, one {# day} other {# days}}. A skill is proposed from {threshold} requests.",
  "skills.dialog.empty": "No requests spotted yet. Close your conversations with /kill-and-check-skill so they get analyzed.",
  "skills.dialog.ready": "Ready to become a skill",
  "skills.dialog.below": "Below the threshold",
  "skills.dialog.count": "{count, plural, one {# request} other {# requests}}",
  "skills.dialog.noSummary": "(no summary)",
  "skills.dialog.scope": "Scope:",
  "skills.dialog.scopeProject": "this project ({name})",
  "skills.dialog.scopeUser": "all my projects",
  "skills.dialog.create": "Create",
  "skills.dialog.createTitle": "Opens a new conversation that creates this skill with you",
  "skills.dialog.refuse": "Decline",
  "skills.dialog.refuseTitle": "Never propose this skill again",
  "skills.dialog.later": "Later",
  "skills.created": "Creation conversation for the skill “{name}” opened.",
  "skills.createFailed": "Unable to open the creation conversation: {error}",
  "skills.noProject": "The folder “{path}” isn't a project known to the app.",
  "skills.conversationTitle": "Skill: {name}",
  "skills.settings.help": "When you close a conversation with /kill-and-check-skill, the app asks it whether what you asked for could become a skill. When the same request comes up often enough, a 💡 icon suggests it. The tab's cross closes without analysis.",
  "skills.settings.windowBefore": "Over the last",
  "skills.settings.windowAfter": "days (and at most one reminder per period)",
  "skills.settings.thresholdBefore": "Propose a skill from",
  "skills.settings.thresholdAfter": "requests",
} as const satisfies Record<string, string>;

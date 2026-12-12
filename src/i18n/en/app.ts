// Texts: app (see src/i18n/index.ts for the format).

export default {
  "app.session.fallbackTitle": "Conversation {id}",
  // Main screen
  "app.loading": "Reading conversations…",
  "app.selectProject": "Select a project.",
  "app.newConversationTitle": "New conversation",
  "app.worktreeAutoName": "(automatic name)",
  "app.conversationNotFound": "conversation not found",
  "app.conversationNotFoundTitle": "Conversation not found",
  "app.conversationMissing": "This conversation can't be found (moved to Trash?).",
  "app.moveToTrash": "Move to Trash",
  "app.andMore": "… and {count} more",

  // Quitting the app
  "app.quit.busy":
    "{count, plural, one {One conversation has an agent working or an action pending.} other {# conversations have an agent working or an action pending.}}\nQuitting will interrupt them (conversations stay saved).",
  "app.quit.title": "Quit Claude Manager",
  "app.quit.ok": "Quit",

  // Categories
  "app.category.deleteConfirm": "Delete the category “{name}”?\nIts {count} project(s) will go back to “Uncategorized”.",
  "app.category.deleteTitle": "Delete category",
  "app.category.new": "New category",
  "app.category.rename": "Rename category",

  // Projects
  "app.project.renameTitle": "Project display name",
  "app.project.renameLabel": "Name (leave empty to use the folder name)",
  "app.project.closeTabsFirst": "Close the open tabs of the project “{name}” first.",
  "app.project.archiveConfirm":
    "Archive the project “{name}”?\n\n{count, plural, =0 {} one {Its # conversation will be archived with it. } other {Its # conversations will be archived with it. }}The project disappears from the sidebar and can be restored from the archive, with its category, color and sections.\nThe project folder is not touched.",
  "app.project.archiveTitle": "Archive project",
  "app.project.notArchived":
    "The project “{name}” was not archived: {count, plural, one {# conversation was} other {# conversations were}} left in place. Those already archived can be restored from the archive.",
  "app.project.archived": "Project “{name}” archived",
  "app.project.restored": "Project “{name}” restored{count, plural, =0 {} one { (# conversation)} other { (# conversations)}}",
  "app.restore.errors": "{count, plural, one {# conversation was} other {# conversations were}} left in the archive:\n{list}",

  // Built-in terminal and conversations
  "app.launch.resume": "Resuming the conversation in a terminal…",
  "app.launch.new": "New conversation in a terminal…",
  "app.maybeActive.title": "Conversation may be running",
  "app.maybeActive.continue": "Continue",
  "app.maybeActive.confirm": "{message}\n\nContinue anyway?",
  "app.openElsewhere.confirm":
    "{message}\nTwo programs writing to the same conversation at the same time can corrupt it.\n\nContinue anyway?",
  "app.closeConversation.confirm": "{warning}\n\nClose “{title}” anyway?",
  "app.closeConversation.title": "Close conversation",
  "app.conversation.archived": "“{title}” archived",
  "app.conversation.restored": "“{title}” restored",
  "app.conversation.trashConfirm": "Move the conversation “{title}” to Trash?\nYou can recover it from Trash.",
  "app.conversation.trashTitle": "Delete conversation",
  "app.conversation.trashed": "Conversation moved to Trash",
  "app.archive.trashConfirm": "Move the archived conversation “{title}” to Trash?",
  "app.archive.trashTitle": "Delete archive",
  "app.archive.trashed": "Archive moved to Trash",
  "app.archive.autoTrashed":
    "{count, plural, =0 {Projects and hubs archived more than {days} days ago removed} one {# conversation archived more than {days} days ago moved to Trash} other {# conversations archived more than {days} days ago moved to Trash}}",
  "app.archive.autoTrashErrors":
    "{count, plural, one {# archived conversation couldn't be moved} other {# archived conversations couldn't be moved}} to Trash:\n{list}",

  // Hand off
  "app.handoff.cancelled": "Hand off cancelled: nothing was created or archived.",
  "app.handoff.successorTitle": "Continuation of {title}",
  "app.handoff.notStarted":
    "Hand off interrupted: the new conversation didn't start. The original conversation is not archived; its handoff summary stays visible there.",
  "app.handoff.archiveFailed": "The continuation took over, but “{title}” couldn't be archived: {error}",
  "app.handoff.done": "Hand off: “{title}” is archived, its continuation took over.",

  // Actions on several conversations
  "app.bulk.trashConfirm":
    "Move {count, plural, one {# conversation} other {# conversations}} to Trash?\nYou can recover {count, plural, one {it} other {them}} from Trash.\n\n{titles}",
  "app.bulk.archiveConfirm":
    "Archive {count, plural, one {# conversation} other {# conversations}}?\nYou can restore {count, plural, one {it} other {them}} from the archive.\n\n{titles}",
  "app.bulk.trashTitle": "Delete conversations",
  "app.bulk.archiveTitle": "Archive conversations",
  "app.bulk.failedItem": "“{title}”: {message}",
  "app.bulk.activeConfirm":
    "{count, plural, one {# conversation was} other {# conversations were}} modified less than 2 minutes ago: {count, plural, one {it may be} other {they may be}} open in Claude Desktop or in another terminal.\n\n{titles}",
  "app.bulk.activeTitle": "Conversations may be running",
  "app.bulk.trashToo": "Move them to Trash too",
  "app.bulk.archiveToo": "Archive them too",
  "app.bulk.ignore": "Skip them",
  "app.bulk.trashed":
    "{count, plural, one {# conversation moved to Trash} other {# conversations moved to Trash}}{skipped, plural, =0 {} one { (# skipped)} other { (# skipped)}}",
  "app.bulk.archived":
    "{count, plural, one {# conversation archived} other {# conversations archived}}{skipped, plural, =0 {} one { (# skipped)} other { (# skipped)}}",
  "app.bulk.noneTrashed": "No conversations deleted ({skipped, plural, one {# skipped} other {# skipped}})",
  "app.bulk.noneArchived": "No conversations archived ({skipped, plural, one {# skipped} other {# skipped}})",
  "app.bulk.failed": "Failed for {count, plural, one {# conversation} other {# conversations}}:\n{list}",

  // Hubs
  "app.hub.created": "Hub “{name}” created",
  "app.hub.createdHint": "Hub “{name}” created: add conversations to it (drag and drop, or “Add to a hub…”)",
  "app.hub.closeTabsFirst": "Close the open tabs of the conversations in the hub “{name}” first.",
  "app.hub.archiveConfirm":
    "Archive the hub “{name}”?\n\n{count, plural, =0 {} one {Its # conversation will be archived with it. } other {Its # conversations will be archived with it. }}The hub disappears from the sidebar and can be restored from the archive, with its conversations.",
  "app.hub.archiveTitle": "Archive hub",
  "app.hub.notArchived":
    "The hub “{name}” was not archived: {count, plural, one {# conversation was} other {# conversations were}} left in place. Those already archived can be restored from the archive.",
  "app.hub.archived": "Hub “{name}” archived",
  "app.hub.restored": "Hub “{name}” restored{count, plural, =0 {} one { (# conversation)} other { (# conversations)}}",
  "app.hub.deleteConfirm": "Delete the hub “{name}”?\nIts conversations stay in their project, only the grouping goes away.",
  "app.hub.deleteTitle": "Delete hub",
  "app.hub.joined": "“{title}” joined the hub “{hub}”",
  "app.hub.theConversation": "The conversation",
  "app.hub.executorNotStarted": "The executor didn't start: its task was not sent.",
  "app.hub.new": "New hub",
  "app.hub.rename": "Rename hub",
  "app.hub.createTitle": "Create a hub",
  "app.hub.createFromExchangeLabel": "Hub name — “{from}” coordinator, “{to}” executor",

  // Dialogs
  "app.dialog.submit": "Confirm",
  "app.dialog.start": "Start",
  "app.worktree.newTitle": "New conversation in a new worktree",
  "app.worktree.nameLabel": "Worktree name (optional)",
  "app.worktree.namePlaceholder": "e.g. login-fix",
  "app.worktree.nameHint":
    "Separate working copy in .claude\\worktrees\\<name>, on the branch worktree-<name>. Without a name, Claude Code picks one.",
  "app.worktree.offerTitle": "Start in a worktree?",
  "app.worktree.offerText":
    "{count, plural, =2 {Two} other {#}} conversations are already running in this folder. Start this one in a worktree so they don't step on each other?",
  "app.worktree.dontAskAgain": "Don't ask again for this project",
  "app.worktree.hereAnyway": "Here anyway",
  "app.worktree.inWorktree": "In a worktree",
  "app.newProject.title": "New project",
  "app.newProject.pickTitle": "Choose or create the project folder",
  "app.newProject.folder": "Folder",
  "app.newProject.noFolder": "No folder chosen",
  "app.newProject.browse": "Browse…",
  "app.newProject.folderHint": "To create a folder, use “New folder” in the selection window.",
  "app.newProject.category": "Category",
  "app.newProject.uncategorized": "Uncategorized",
  "app.newProject.displayName": "Display name (optional)",
  "app.newProject.displayNamePlaceholder": "Folder name by default",
  "app.newProject.language": "Language of Claude's replies",
  "app.newProject.languageDefault": "Default (usual setting)",
  "app.newProject.languageHint": "Saved in the project's .claude\\settings.local.json.",
  "app.newProject.startConversation": "Start a new conversation in this folder",

  // Color picker
  "app.color.custom": "Custom color",
  "app.color.none": "None",

  // Conversation state
  "app.activity.runningCount": "{count, plural, one {# conversation working} other {# conversations working}}",
  "app.activity.actionCount": "{count, plural, one {# conversation needing action} other {# conversations needing action}}",
  "app.activity.warnRunning": "The agent is working: closing will stop it midway.",
  "app.activity.warnPermission": "An action is waiting for your permission: closing will cancel it.",
  "app.activity.closed": "Closed",
  "app.activity.running": "Working",
  "app.activity.yours": "Your turn: Claude is waiting for your next message",
  "app.activity.permission": "Action needed: permission requested",
  "app.activity.question": "Action needed: question asked",
  "app.activity.error": "Action needed: error, resend your message",
  "app.activity.errorDetail": "Action needed: error ({detail}), resend your message",

  // System notifications (src/notify.ts), under the conversation title
  "app.notification.turnEnd": "Finished its turn",
  "app.notification.permission": "Waiting for your permission",
  "app.notification.question": "Waiting for your answer",
  "app.notification.error": "Turn interrupted by an error: resend your message",
  "app.notification.untitled": "Conversation",

  // Updates
  "app.update.title": "Updates",
  "app.update.upToDate": "You're on the latest version.",
  "app.update.upToDateVersion": "You're on the latest version ({version}).",
  "app.update.available":
    "Version {version} is available (current: {current}).{notes}\n\nDownload and install now? The app will close during installation.",
  "app.update.availableTitle": "Update available",
  "app.update.install": "Install",
  "app.update.later": "Later",
  "app.update.failed": "Couldn't check for or install the update:\n{message}",
  "app.update.checking": "Checking…",
  "app.update.downloading": "Downloading…",
  "app.update.downloadingPercent": "Downloading {percent}%",
  "app.update.check": "Check for updates",
  "app.update.checkTooltip": "Asks GitHub whether a new version exists",

  // Command palette (Ctrl+K)
  "app.palette.title": "Command palette",
  "app.palette.placeholder": "Conversation, project or action…",
  "app.palette.empty": "No results",
  "app.palette.help": "↑ ↓ to choose · Enter to run · Esc to close",
  "app.palette.openBadge": "open",
  "app.palette.newConversation": "New conversation in {project}",
  "app.palette.closeTab": "Close tab “{title}”",
  "app.palette.exportTab": "Export “{title}” as Markdown…",
  "app.palette.duplicateTab": "Duplicate “{title}”",
  "app.palette.searchShortcut": "{mod}+Shift+F",

  // Usage limits
  "app.limits.tooltip":
    "Usage limits of your Claude plan (Pro, Max), as Claude Code receives them.\nThe figures only update while a conversation is running in the app.",
  "app.limits.minutesAgo": "{count} min ago",
  "app.limits.hoursAgo": "{count} h ago",
  "app.limits.daysAgo": "{count} d ago",
  "app.limits.label": "{label}:",
  "app.limits.percent": "{pct}%",
  "app.limits.reset": "reset",
  "app.limits.compareTooltip": "Compare with theoretical usage (linear over the week)",
  "app.limits.over": "Theoretical: {pct}% · {diff} pts over",
  "app.limits.under": "Theoretical: {pct}% · {diff} pts of margin",
  "app.limits.even": "Theoretical: {pct}% · right on pace",
  "app.limits.fiveHours": "5 h",
  "app.limits.week": "Week",
  "app.limits.updated": "updated {age}",
  "app.limits.empty": "Start a conversation to see your limits",

  // Archive
  "app.archives.title": "Archive",
  "app.archives.autoTrash": "Moved to Trash after {days, plural, one {# day} other {# days}} in the archive (change it in Settings › Display).",
  "app.archives.intro": "Archived conversations are stored in {path} and no longer appear in Claude Code.",
  "app.archives.projects": "Archived projects",
  "app.archives.hubs": "Archived hubs",
  "app.archives.conversations": "Archived conversations",
  "app.archives.empty": "No archived conversations.",
  "app.archives.archivedOnMasc": "archived on {date}",
  "app.archives.archivedOnFem": "archived on {date}",
  "app.archives.lastActivity": "last activity {date}",
  "app.archives.conversationCount": "{count, plural, =0 {no conversations} one {# conversation} other {# conversations}}",
  "app.archives.messageCount": "{count, plural, one {# message} other {# messages}}",
  "app.archives.restoreProject": "Restore project",
  "app.archives.restoreProjectTooltip": "Puts the project back in the sidebar, with the conversations archived with it",
  "app.archives.restoreHub": "Restore hub",
  "app.archives.restoreHubTooltip": "Puts the hub back in the sidebar, with the conversations archived with it",
  "app.archives.parentTooltip": "Open the original conversation of this hand off",
  "app.archives.parent": "Continuation of {title}",
  "app.archives.successorTooltip": "Open the conversation that took over",
  "app.archives.successor": "Continuation: {title}",

  // Global search
  "app.search.title": "Search everywhere",
  "app.search.intro": "In the messages and replies of all conversations, archived ones included. Case and accents ignored.",
  "app.search.placeholder": "A word, a phrase…",
  "app.search.searching": "Searching…",
  "app.search.noResult": "No conversation contains this text.",
  "app.search.summary":
    "{count, plural, one {# conversation} other {# conversations}} in {projects, plural, one {# project} other {# projects}}",
  "app.search.truncated": "(list limited to the most recent)",
  "app.search.elapsed": "{ms} ms",
  "app.search.tooShort": "Type at least {count} characters.",
  "app.search.open": "Open conversation",
  "app.search.archived": "archived",
  "app.search.matchCount": "{count, plural, one {# message} other {# messages}}",
  "app.search.you": "You",
  "app.search.more": "and {count, plural, one {# other message} other {# other messages}}",

  // Usage dashboard
  "app.usage.title": "Usage",
  "app.usage.intro": "Tokens read and written by Claude Code conversations (archives and subagents included), computed on this machine from the conversation files. Your plan isn't billed per token: these are orders of magnitude.",
  "app.usage.period": "{days} days",
  "app.usage.showCost": "API equivalent",
  "app.usage.costTooltip": "What these tokens would cost at Anthropic's public API prices (prices as of {date}). Indicative only: your plan isn't billed per token.",
  "app.usage.refresh": "Recalculate",
  "app.usage.loading": "Calculating…",
  "app.usage.empty": "No reply from Claude in this period.",
  "app.usage.reread": "Re-read without cache",
  "app.usage.rereadHint": "Input + cache write: context re-read at full price (or more), for instance after the cache expired.",
  "app.usage.cacheRead": "Cache read",
  "app.usage.cacheReadHint": "Context re-read from the prompt cache, about ten times cheaper than input.",
  "app.usage.output": "Output",
  "app.usage.outputHint": "Tokens written by Claude (replies, tool calls, thinking).",
  "app.usage.cacheRate": "Cache rate",
  "app.usage.cacheRateHint": "Cache read / (cache read + cache write + input). The higher, the less context is re-read at full price.",
  "app.usage.cost": "API equivalent",
  "app.usage.subagentsShare": "Including subagents: {tokens} tokens ({pct})",
  "app.usage.byDay": "By day",
  "app.usage.max": "max. {tokens} tokens / day",
  "app.usage.topConversations": "The 10 most expensive conversations",
  "app.usage.open": "Open the conversation",
  "app.usage.withSubagents": "subagents: {tokens}",
  "app.usage.rereadShort": "{tokens} uncached",
  "app.usage.cacheShort": "cache {pct}",
  "app.usage.byProject": "By project",
  "app.usage.byModel": "By model",
  "app.usage.unknownModel": "Unknown model",
  "app.usage.detail.input": "Input: {tokens}",
  "app.usage.detail.cacheWrite": "Cache write: {tokens}",
  "app.usage.detail.cacheRead": "Cache read: {tokens}",
  "app.usage.detail.output": "Output: {tokens}",
  "app.usage.detail.subagents": "Including subagents: {tokens}",
} as const satisfies Record<string, string>;

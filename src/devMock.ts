// Faux backend pour travailler l'interface dans un simple navigateur (`npm run dev`,
// hors de Tauri). Chargé uniquement en développement, jamais dans l'exécutable.
// Les données sont fictives : aucune lecture de ~/.claude.

import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import { ERR_ACTIVE, type ChangeBlock, type CheckDrift, type Config, type ConversationUsage, type DayUsage, type Hub, type HubRole, type OpenConversation, type ProjectCheck, type ProjectInfo, type Review, type ReviewThread, type ScanResult, type SearchResult, type SessionHits, type SessionInfo, type Tokens, type TurnCheckResult, type TurnChecks, type UsageReport } from "./api";
import type { ChunkMeta, ConversationEntry, DiffLine, Todo } from "./conversation";
import type { SlashEntry } from "./slashCommands";
import type { Draft } from "./drafts";
import type { SkillFile } from "./skillFiles";
import type { FileList } from "./fileMentions";
import type { PtyMessage } from "./pty";
import type { HubMessage, NameUse } from "./messages";
import type { ContextInfo, Suggestion } from "./suggestions";
import rules from "./sharedRules.json";

const now = Date.now();
const iso = (hoursAgo: number) => new Date(now - hoursAgo * 3600_000).toISOString();
/** Erreur codée du backend quand une conversation a été modifiée il y a peu (voir `ui_err`). */
const activeError = (where: "here" | "elsewhere") => JSON.stringify({ uiError: ERR_ACTIVE, params: { where } });

function session(key: string, n: number, title: string, hoursAgo: number, source: SessionInfo["titleSource"] = "custom"): SessionInfo {
  return {
    id: `${n.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`,
    projectKey: key,
    cwd: null,
    title,
    titleSource: source,
    firstPrompt: `Premier message de « ${title} »`,
    createdAt: iso(hoursAgo + 3),
    updatedAt: iso(hoursAgo),
    messageCount: 10 + ((n * 7) % 90),
    fileSize: 1000,
    modifiedMs: now - hoursAgo * 3600_000,
    skippedLines: n === 3 ? 1 : 0,
    // Poids de départ entre ~26 k et ~50 k jetons (médiane affichée dans l'en-tête du projet).
    startTokens: 26_000 + ((n * 7_919) % 24_000),
  };
}

let nextSessionNumber = 1;

/** Propositions de skills fictives : revue faite, propositions créées ou refusées. */
let skillsReviewed = false;
const skillsDone = new Set<string>();

function project(name: string, sessions: [string, number][], opts: Partial<ProjectInfo> = {}): ProjectInfo {
  const path = `C:\\Users\\moi\\Projets\\${name}`;
  const key = path.replace(/[^A-Za-z0-9]/g, "-");
  // Numéro unique par conversation (les identifiants ne doivent pas se répéter d'un projet à l'autre).
  const list = sessions.map(([t, h], i) => session(key, nextSessionNumber++, t, h, i === 2 ? "prompt" : "custom"));
  return { key, path, exists: true, isTemp: false, noProject: false, lastActivity: list[0]?.updatedAt ?? null, sessions: list, ...opts };
}

let scan: ScanResult = {
  terminal: "Windows Terminal",
  claudeRoot: "C:\\Users\\moi\\.claude\\projects",
  appDir: "C:\\Users\\moi\\AppData\\Roaming\\claude-manager",
  config: null,
  projects: [
    project("SiteVitrine", [["Refonte de la page d'accueil", 1], ["Formulaire de contact", 30], ["Peux-tu corriger le bug du menu mobile qui ne se ferme pas ?", 80]]),
    // « Ouverte dans Desktop » : modifiée il y a 30 s (avertissement à la reprise).
    project("JeuDeCartes", [["Ouverte dans Desktop", 30 / 3600], ["Moteur de règles", 5], ["Deck builder", 50]]),
    // « Grosse conversation » : ~3 000 éléments (mesure des performances, voir bigTranscript).
    project("Scripts", [["Sauvegarde automatique", 200], ["Grosse conversation (3 000 éléments)", 150]]),
    project("AncienProjet", [["Migration", 900]], { exists: false }),
    project("Brouillon", [["Test", 3]], { isTemp: true, path: "C:\\Users\\moi\\AppData\\Local\\Temp\\Brouillon" }),
    project("Nouveau", []),
    // Entrée fixe « Hors projet », sans conversation au départ.
    project("no-project", [], { noProject: true, path: "C:\\Users\\moi\\AppData\\Roaming\\claude-manager\\no-project" }),
  ],
};

const site = scan.projects[0];
const jeu = scan.projects[1];

// Conversations de worktree, rangées sous « SiteVitrine » (fichier dans le dossier du worktree).
{
  const parent = site;
  for (const [n, name, title, h, exists] of [
    [101, "amazing-chatelet-759adf", "Essai d'un nouveau thème", 2, true],
    [102, "old-branch-1a2b3c", "Ancienne expérience", 120, false],
  ] as const) {
    const path = `${parent.path}\\.claude\\worktrees\\${name}`;
    const s = session(path.replace(/[^A-Za-z0-9]/g, "-"), n, title, h);
    parent.sessions.push({ ...s, cwd: path, worktree: { name, path, exists } });
  }
  parent.sessions.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
}

let config: Config = {
  version: 2,
  categories: [
    { id: "perso", name: "Perso", color: "#7c3aed", projectKeys: [jeu.key] },
    { id: "travail", name: "Travail", color: null, projectKeys: [site.key, scan.projects[2].key] },
  ],
  projects: {
    [site.key]: {
      color: "#fde68a",
      displayName: "Site vitrine",
      // Vérifications de fin de tour : voir fakeTurnChecks.
      checks: {
        enabled: true,
        autoFix: true,
        items: [
          { command: "npm test", dir: "", patterns: ["*.js", "*.ts"], validated: true },
          { command: "npm run build", dir: "", patterns: ["*.js", "*.ts", "*.css"], validated: true },
        ],
      },
      sections: [
        { id: "sec-front", name: "Interface", color: "#2563eb", conversationIds: [site.sessions[0].id, site.sessions[2].id], collapsed: false },
        // « id-disparu » : conversation qui n'existe plus, ignorée à l'affichage.
        { id: "sec-back", name: "Formulaires", color: null, conversationIds: ["id-disparu"], collapsed: false },
      ],
    },
    [jeu.key]: { sections: [{ id: "sec-regles", name: "Règles", color: "#059669", conversationIds: [jeu.sessions[1].id], collapsed: true }] },
  },
  conversations: { [site.sessions[1].id]: { color: "#dc2626" }, [site.sessions[2].id]: { color: "#fde68a" } },
  archives: [],
  showTempProjects: false,
  groupTabs: true,
  reopenTabs: true,
  sleepIdleTabs: true,
  sleepIdleMinutes: 30,
  archiveAutoTrash: true,
  archiveTrashDays: 15,
  notificationsEnabled: true,
  notifyTurnEnd: true,
  notifyActionRequired: true,
  showThinking: true,
  permissionCards: true,
  terminalFontSize: 13,
  suggestions: { disabled: [], contextThreshold: rules.contextThreshold.default, cacheAlertPercent: rules.cacheAlertPercent.default },
  handoffLinks: {},
  handoffPrompt: null,
  handoffReview: false,
  language: null,
  modules: {
    review: { enabled: false, basePitch: null, maxIterations: 3, model: null, effort: null, projects: {} },
    skills: { enabled: true, windowDays: 7, threshold: 3 },
    chantier: { enabled: false },
    scheduledTasks: { enabled: false },
  },
  // Hub fictif : deux conversations de « SiteVitrine » et une de « JeuDeCartes ».
  hubs: [
    {
      id: "hub-demo",
      name: "Refonte du site",
      color: "#0891b2",
      members: [
        { conversationId: site.sessions[0].id, role: "coordinateur" },
        { conversationId: site.sessions[1].id, role: "executant" },
        { conversationId: jeu.sessions[1].id, role: "executant" },
      ],
      createdAt: now - 86_400_000,
      archived: null,
    },
  ],
};

/** Modifie un hub (mêmes règles que hubs.rs) ; erreur s'il n'existe plus. */
function changeHub(id: string, f: (h: Hub) => Hub): Config {
  if (!config.hubs.some((h) => h.id === id)) throw "Ce hub n'existe plus.";
  config = { ...config, hubs: config.hubs.map((h) => (h.id === id ? f(h) : h)) };
  return config;
}

/** Range une conversation dans un hub (elle quitte les autres ; un seul coordinateur). */
function setHubMember(hubId: string, conversationId: string, role: HubRole): Config {
  changeHub(hubId, (h) => h);
  config = {
    ...config,
    hubs: config.hubs.map((h) => {
      if (h.id !== hubId) return { ...h, members: h.members.filter((m) => m.conversationId !== conversationId) };
      const members = h.members.map((m) => (role === "coordinateur" && m.role === "coordinateur" ? { ...m, role: "executant" as HubRole } : m));
      const i = members.findIndex((m) => m.conversationId === conversationId);
      if (i >= 0) members[i] = { conversationId, role };
      else members.push({ conversationId, role });
      return { ...h, members };
    }),
  };
  return config;
}

/** Brouillons enregistrés, par conversation. */
const fakeDrafts = new Map<string, Draft>();

/** Une conversation supprimée quitte son hub. */
function dropFromHubs(id: string) {
  config = { ...config, hubs: config.hubs.map((h) => ({ ...h, members: h.members.filter((m) => m.conversationId !== id) })) };
}

/** Recherche globale fictive : chaque conversation « contient » la requête dans un message. */
function mockSearchAll(query: string): SearchResult {
  const q = query.trim();
  if (q.length < 2) return { sessions: [], truncated: false, cancelled: false, elapsedMs: 0 };
  const sessions: SessionHits[] = scan.projects
    .flatMap((p) => p.sessions.map((s) => ({ p, s })))
    .filter((_, i) => i % 2 === 0)
    .map(({ p, s }, i) => ({
      projectKey: p.key,
      projectPath: p.path,
      sessionId: s.id,
      title: s.title,
      updatedAt: s.updatedAt,
      archived: false,
      matchCount: 1 + (i % 5),
      hits: [
        { role: "user", line: 3, uuid: null, excerpt: { before: "Peux-tu regarder ", matched: q, after: " dans le menu principal ?" } },
        { role: "assistant", line: 8, uuid: null, excerpt: { before: "…j'ai modifié ", matched: q, after: " et ajouté un test." } },
      ].slice(0, 1 + (i % 2)) as SessionHits["hits"],
    }));
  for (const a of config.archives) {
    sessions.push({ projectKey: a.projectKey, projectPath: a.projectPath, sessionId: a.sessionId, title: a.title, updatedAt: a.updatedAt, archived: true, matchCount: 1, hits: [{ role: "user", line: 1, uuid: null, excerpt: { before: "", matched: q, after: " (archive)" } }] });
  }
  return { sessions, truncated: false, cancelled: false, elapsedMs: 12 };
}

/** Conversations archivées, pour pouvoir les restaurer. */
const archived = new Map<string, SessionInfo>();


// ---- Faux terminal intégré : affiche une invite et renvoie ce qu'on tape. -------------
// « /exit » termine le faux `claude`, pour tester l'état « terminé » et « Relancer ».

// Nouvelle conversation (`--session-id`) : le premier message crée son « fichier » (elle
// apparaît dans le scan avec ce message pour titre) ; « /exit » avant tout message la laisse sans fichier.

// Nouveau worktree (`--worktree [nom]`) : le « fichier » est rangé dans le dossier du worktree
// et la conversation apparaît sous le projet parent, avec le badge « worktree » (ticket 08).
// Faux dépôts git : SiteVitrine et JeuDeCartes.

const fakePtys = new Map<string, { cwd: string; line: string; worktree?: string }>();
/** Canal de sortie de chaque faux terminal (comme `LaunchSpec::output` : le dernier donné). */
const fakeChannels = new Map<string, { onmessage: (m: PtyMessage) => void }>();
const attachChannel = (key: string, a: Record<string, unknown>) => {
  if (a.onOutput) fakeChannels.set(key, a.onOutput as { onmessage: (m: PtyMessage) => void });
};
const ptySend = (key: string, m: PtyMessage, delay = 0) => setTimeout(() => fakeChannels.get(key)?.onmessage(m), delay);
const ptyOut = (key: string, data: string) => ptySend(key, { kind: "data", data });
const fakeGitRepos = () => [site.path, jeu.path];

/** Simule l'écriture du `.jsonl` d'une nouvelle conversation au premier message. */
function fakeFirstMessage(id: string, cwd: string, text: string, worktree?: string) {
  if (scan.projects.some((p) => p.sessions.some((s) => s.id === id))) return;
  const p = scan.projects.find((x) => x.path === cwd);
  if (!p) return;
  let s: SessionInfo = { ...session(p.key, 0, text, 0), id, title: text, titleSource: "prompt", firstPrompt: text, messageCount: 2 };
  if (worktree !== undefined) {
    const name = worktree || "brave-jumping-otter";
    const path = `${p.path}\\.claude\\worktrees\\${name}`;
    s = { ...s, projectKey: path.replace(/[^A-Za-z0-9]/g, "-"), cwd: path, worktree: { name, path, exists: true } };
  }
  p.sessions = [s, ...p.sessions];
  scan = { ...scan };
  setTimeout(() => emit("sessions-changed", null), 300);
}

/**
 * « Dupliquer » (`--fork-session`) : la copie a vite son fichier, avec l'historique, le titre
 * et les dates de l'originale (comme le fichier copié par Claude Code) ; l'interface l'affiche
 * « <titre> (copie) » juste sous l'originale.
 */
function fakeFork(sourceId: string, id: string) {
  const p = scan.projects.find((x) => x.sessions.some((s) => s.id === sourceId));
  const source = p?.sessions.find((s) => s.id === sourceId);
  if (!p || !source || p.sessions.some((s) => s.id === id)) return;
  const history = fakeTranscript(sourceId);
  if (history) transcripts.set(id, history.map((e) => ({ ...e })));
  setTimeout(() => {
    p.sessions = [...p.sessions, { ...source, id }];
    scan = { ...scan };
    emit("sessions-changed", null);
    changed(id); // le watcher signale le nouveau .jsonl
  }, 600);
}

// ---- Faux fichiers de conversation (interface de conversation, ticket 05) ---------------
// Une conversation existante a une transcription de démonstration (messages, commande,
// lecture, modification avec différence) ; chaque message envoyé y ajoute une réponse
// fictive, écrite en plusieurs fois comme le ferait Claude Code. La « position » renvoyée
// est simplement le nombre de lignes déjà lues.

const transcripts = new Map<string, ConversationEntry[]>();

/** Liste de tâches de la démonstration, `done` premières tâches terminées, la suivante en cours. */
function demoTodos(done: number): Todo[] {
  const list: [string, string][] = [
    ["Lire le script du menu", "Lecture du script du menu"],
    ["Corriger la fermeture du menu", "Correction de la fermeture du menu"],
    ["Mettre à jour aria-expanded", "Mise à jour d'aria-expanded"],
    ["Lancer les tests", "Lancement des tests"],
  ];
  return list.map(([content, activeForm], i) => ({ content, activeForm, status: i < done ? "completed" : i === done ? "in_progress" : "pending" }));
}

/**
 * Transcription de démonstration. Lignes 3 et 8 : messages trouvés par la fausse recherche.
 * Raisonnement repliable (ligne 4) et liste de tâches épinglée (dernier TodoWrite, ligne 8).
 */
function demoTranscript(): ConversationEntry[] {
  const diff: DiffLine[] = [
    { op: " ", text: "function toggleMenu() {" },
    { op: "-", text: "  menu.classList.add('open');" },
    { op: "+", text: "  menu.classList.toggle('open');" },
    { op: "+", text: "  button.setAttribute('aria-expanded', menu.classList.contains('open'));" },
    { op: " ", text: "}" },
  ];
  const longOutput = Array.from({ length: 40 }, (_, i) => `${i + 1}\tligne ${i + 1} du fichier menu.js`).join("\n");
  return [
    { kind: "notice", line: 1, uuid: "d1", text: "Interrompu par l'utilisateur" },
    { kind: "user", line: 3, uuid: "d3", text: "Peux-tu regarder le menu principal ?\nIl ne se ferme pas sur mobile.", command: false },
    {
      kind: "thinking",
      line: 4,
      uuid: "d4",
      text: "Le menu « ne se ferme pas » : sans doute un `classList.add` au lieu d'un `toggle`.\n\nJe vérifie d'abord l'état du dépôt, puis je lis `menu.js` avant de modifier quoi que ce soit.",
      truncated: false,
    },
    { kind: "assistant", line: 4, uuid: "d4", text: "Je regarde **le menu** et le script associé." },
    { kind: "tool", line: 4, uuid: "d4t", id: "tw1", name: "TodoWrite", title: "", detail: null, path: null, diff: null, diffTruncated: false, todos: demoTodos(0) },
    { kind: "toolResult", line: 4, toolUseId: "tw1", text: "Todos have been modified successfully.", isError: false, truncated: false, size: 0, offset: 0, partial: false },
    { kind: "tool", line: 5, uuid: "d5", id: "t1", name: "Bash", title: "git status --short", detail: "État du dépôt", path: null, diff: null, diffTruncated: false },
    { kind: "toolResult", line: 6, toolUseId: "t1", text: " M src/menu.js\n?? notes.txt", isError: false, truncated: false, size: 0, offset: 0, partial: false },
    { kind: "tool", line: 7, uuid: "d7", id: "t2", name: "Read", title: "C:\\Users\\moi\\Projets\\SiteVitrine\\src\\menu.js", detail: null, path: null, diff: null, diffTruncated: false },
    { kind: "toolResult", line: 7, toolUseId: "t2", text: longOutput, isError: false, truncated: false, size: 0, offset: 0, partial: false },
    {
      kind: "assistant",
      line: 8,
      uuid: "d8",
      text: "J'ai trouvé le problème :\n\n1. le menu est **ouvert** mais jamais refermé ;\n2. `aria-expanded` n'est pas mis à jour.\n\n```js\nmenu.classList.toggle('open');\n```\n\nPour vérifier :\n\n```bash\nnpm test -- menu\n```\n\n```powershell\nGet-ChildItem src\n```\n\nCôté application, la même logique en TypeScript et en Rust :\n\n```ts\n// Bascule du menu\nexport function toggleMenu(menu: HTMLElement): boolean {\n  const open = menu.classList.toggle(\"open\");\n  menu.setAttribute(\"aria-expanded\", String(open));\n  return open;\n}\n```\n\n```rust\n/* État du menu */\nfn toggle(open: &mut bool) -> &'static str {\n    *open = !*open;\n    if *open { \"ouvert\" } else { \"fermé\" }\n}\n```\n\n```json\n{ \"menu\": { \"open\": false, \"items\": 3 } }\n```\n\n| Fichier | Changement |\n| --- | --- |\n| menu.js | bascule |\n\nVoir [la doc](https://example.com) (ouverte dans le navigateur).",
    },
    { kind: "tool", line: 8, uuid: "d8t", id: "tw2", name: "TodoWrite", title: "", detail: null, path: null, diff: null, diffTruncated: false, todos: demoTodos(2) },
    { kind: "toolResult", line: 8, toolUseId: "tw2", text: "Todos have been modified successfully.", isError: false, truncated: false, size: 0, offset: 0, partial: false },
    { kind: "tool", line: 9, uuid: "d9", id: "t3", name: "Edit", title: "C:\\Users\\moi\\Projets\\SiteVitrine\\src\\menu.js", detail: null, path: "C:\\Users\\moi\\Projets\\SiteVitrine\\src\\menu.js", diff, diffTruncated: false },
    { kind: "toolResult", line: 10, toolUseId: "t3", text: "The file has been updated.", isError: false, truncated: false, size: 0, offset: 0, partial: false },
    { kind: "tool", line: 11, uuid: "d11", id: "t4", name: "Bash", title: "npm test", detail: "Lance les tests", path: null, diff: null, diffTruncated: false },
    { kind: "toolResult", line: 12, toolUseId: "t4", text: "Exit code 1\n1 test échoué : menu.test.js", isError: true, truncated: false, size: 0, offset: 0, partial: false },
    { kind: "tool", line: 12, uuid: "d12a", id: "t5", name: "Grep", title: "toggleMenu", detail: "src", path: null, diff: null, diffTruncated: false },
    { kind: "toolResult", line: 12, toolUseId: "t5", text: "src/menu.js:3\nsrc/menu.test.js:8", isError: false, truncated: false, size: 0, offset: 0, partial: false },
    {
      kind: "tool",
      line: 12,
      uuid: "d12b",
      id: "t6",
      name: "mcp__Claude_Browser__browser_batch",
      title: '{"actions":[{"name":"navigate","input":{"url":"http://localhost:1420"}},{"name":"computer","input":{"action":"screenshot"}}]}',
      detail: null,
      path: null,
      diff: null,
      diffTruncated: false,
    },
    { kind: "toolResult", line: 12, toolUseId: "t6", text: "Capture d'écran prise.", isError: false, truncated: false, size: 0, offset: 0, partial: false },
    { kind: "tool", line: 12, uuid: "d12c", id: "t7", name: "Read", title: "C:\\Users\\moi\\Projets\\SiteVitrine\\src\\menu.test.js", detail: null, path: null, diff: null, diffTruncated: false },
    { kind: "toolResult", line: 12, toolUseId: "t7", text: "1\timport { toggleMenu } from './menu.js';", isError: false, truncated: false, size: 0, offset: 0, partial: false },
    // Sous-agents (fil lu au dépliage, voir fakeSubagentRead) : l'un se déroule, l'autre est introuvable.
    { kind: "tool", line: 12, uuid: "d12e", id: "ag1", name: "Agent", title: "Chercher les autres menus", detail: null, path: null, diff: null, diffTruncated: false },
    { kind: "toolResult", line: 12, toolUseId: "ag1", text: "Async agent launched successfully.\nagentId: a1b2c3", isError: false, truncated: false, size: 0, offset: 0, partial: false },
    { kind: "tool", line: 12, uuid: "d12f", id: "ag2", name: "Task", title: "Relire l'accessibilité", detail: null, path: null, diff: null, diffTruncated: false },
    { kind: "toolResult", line: 12, toolUseId: "ag2", text: "Deux boutons sans libellé dans l'en-tête.", isError: false, truncated: false, size: 0, offset: 0, partial: false },
    { kind: "assistant", line: 12, uuid: "d12d", text: "Le test attendait l'ancien comportement : je le mets à jour." },
    { kind: "user", line: 13, uuid: "d13", text: "/model opus", command: true },
    { kind: "notice", line: 14, uuid: "d14", text: "Modèle : opus" },
  ];
}

// ---- Faux messages entre conversations du hub fictif (voir src/messages.ts) ---------------
// Le coordinateur confie le formulaire à un exécutant, qui rend compte ; une conversation hors
// du hub (Claude Desktop, nom brut « local_… ») écrit aussi au coordinateur.

const DEMO_COORD = site.sessions[0].id;
const DEMO_EXEC = site.sessions[1].id;
const DEMO_TASK = [
  "Peux-tu prendre le **formulaire de contact** ?",
  "",
  "- validation côté client ;",
  "- message de confirmation après l'envoi.",
  "",
  "Rends-moi compte avec SendMessage quand c'est fait.",
].join("\n");
const DEMO_REPORT = "Formulaire terminé : validation des champs, message de confirmation, tests à jour (`npm test` passe).";
const DEMO_OUTSIDE = "J'ai relevé deux contrastes insuffisants sur la page d'accueil (boutons secondaires).";

/** Noms de messagerie du faux backend. */
const fakeNames: NameUse[] = [
  { name: "sitevitrine-c0", sessionId: DEMO_COORD, since: now - 86_400_000 },
  { name: "sitevitrine-e1", sessionId: DEMO_EXEC, since: now - 86_400_000 },
];

/** Messages ajoutés aux transcriptions des membres du hub fictif. */
function demoMessages(id: string): ConversationEntry[] {
  const m = (line: number, sent: boolean, peer: string, text: string, hoursAgo: number, summary: string | null = null, peerName: string | null = null): ConversationEntry => ({
    kind: "message",
    line,
    uuid: `msg${line}`,
    id: sent ? `tm${line}` : null,
    sent,
    peer,
    peerName,
    summary,
    text,
    truncated: false,
    timestamp: iso(hoursAgo),
  });
  if (id === DEMO_COORD)
    return [
      m(15, true, "sitevitrine-e1", DEMO_TASK, 5, "Ticket : formulaire de contact"),
      m(16, false, "sitevitrine-e1", DEMO_REPORT, 2, null, "sitevitrine-e1"),
      m(17, false, "local_5b2e9a7c-0000-4000-8000-000000000000", DEMO_OUTSIDE, 1, null, "Revue d'accessibilité"),
    ];
  if (id === DEMO_EXEC)
    return [m(15, false, "sitevitrine-c0", DEMO_TASK, 5, null, "sitevitrine-c0"), m(16, true, "sitevitrine-c0", DEMO_REPORT, 2, "Formulaire terminé")];
  return [];
}

/** Fil du hub fictif (même résultat que `messages::hub_thread`). */
function fakeHubMessages(hubId: string): HubMessage[] {
  const hub = config.hubs.find((h) => h.id === hubId);
  const members = new Set(hub?.members.map((m) => m.conversationId) ?? []);
  const peer = (id: string, name: string) => ({ conversationId: members.has(id) ? id : null, name });
  const list: HubMessage[] = [];
  if (members.has(DEMO_COORD) || members.has(DEMO_EXEC)) {
    list.push({ from: peer(DEMO_COORD, "sitevitrine-c0"), to: peer(DEMO_EXEC, "sitevitrine-e1"), summary: "Ticket : formulaire de contact", text: DEMO_TASK, timestamp: iso(5) });
    list.push({ from: peer(DEMO_EXEC, "sitevitrine-e1"), to: peer(DEMO_COORD, "sitevitrine-c0"), summary: "Formulaire terminé", text: DEMO_REPORT, timestamp: iso(2) });
  }
  if (members.has(DEMO_COORD))
    list.push({ from: { conversationId: null, name: "Revue d'accessibilité" }, to: peer(DEMO_COORD, "sitevitrine-c0"), summary: null, text: DEMO_OUTSIDE, timestamp: iso(1) });
  return list;
}

/**
 * Grosse conversation fictive (perf-interface, ticket 01) : ~3 000 éléments, tours de Claude
 * avec textes Markdown, actions (dont des différences de code et quelques erreurs), résultats
 * et notices. Pour mesurer : nombre de nœuds (`document.querySelectorAll("*").length`), temps
 * de rendu (React Profiler) à l'ouverture et quand un message envoyé ajoute une réponse.
 */
const BIG_TITLE = "Grosse conversation (3 000 éléments)";

function bigTranscript(): ConversationEntry[] {
  const t: ConversationEntry[] = [];
  const tools = ["Read", "Bash", "Grep", "Edit", "Bash", "Read"];
  let line = 0;
  for (let turn = 0; t.length < 3000; turn++) {
    t.push({ kind: "user", line: ++line, uuid: `g${line}`, text: `Étape ${turn + 1} : peux-tu continuer le refactoring du module ${turn % 7} ?`, command: false });
    t.push({ kind: "assistant", line: ++line, uuid: `g${line}`, text: `Je regarde **le module ${turn % 7}**.\n\n- point 1 : lecture des fichiers ;\n- point 2 : \`npm test\` ensuite.` });
    for (let k = 0; k < 6; k++) {
      const name = tools[(turn + k) % tools.length];
      const id = `big${line + 1}`;
      const path = `C:\\Users\\moi\\Projets\\Scripts\\src\\module${turn % 7}\\fichier${k}.ts`;
      const diff: DiffLine[] | null = name === "Edit" ? [{ op: "-", text: `const a = ${k};` }, { op: "+", text: `const a = ${k + 1};` }] : null;
      t.push({ kind: "tool", line: ++line, uuid: `g${line}`, id, name, title: name === "Bash" ? "npm test" : name === "Grep" ? `module${k}` : path, detail: null, path: name === "Edit" ? path : null, diff, diffTruncated: false });
      const failed = name === "Bash" && turn % 5 === 0;
      t.push({ kind: "toolResult", line: ++line, toolUseId: id, text: failed ? "Exit code 1\n1 test échoué" : `résultat ${k}\n`.repeat(8), isError: failed, truncated: false, size: 0, offset: 0, partial: false });
      if (k === 2) t.push({ kind: "assistant", line: ++line, uuid: `g${line}`, text: "Les tests passent ; je continue avec la suite.\n\n```bash\nnpm run build\n```" });
    }
    t.push({ kind: "assistant", line: ++line, uuid: `g${line}`, text: `Étape ${turn + 1} terminée : **6 actions**, voir le détail ci-dessus.` });
    if (turn % 25 === 24) t.push({ kind: "notice", line: ++line, uuid: null, text: "Interrompu par l'utilisateur" });
  }
  return t;
}

function fakeTranscript(id: string): ConversationEntry[] | null {
  let t = transcripts.get(id);
  const s = t ? null : scan.projects.flatMap((p) => p.sessions).find((x) => x.id === id);
  if (s) transcripts.set(id, (t = s.title === BIG_TITLE ? bigTranscript() : [...demoTranscript(), ...demoMessages(id)]));
  return t ?? null;
}

const changed = (id: string) => setTimeout(() => emit("conversation-changed", id), 0);

const DEMO_GRILL = `Avant de toucher au menu, trois points à trancher.

---

❓ **Q1** - **Où ranger l'état du menu ?** : aujourd'hui il vit dans une classe CSS.
- **(a)** Garder la classe \`open\`.
- **(b)** Un attribut \`data-state\`.

➡️ Je recommande (a) : c'est ce que les tests vérifient déjà.

---

❓ **Q2 - Fermer le menu au clic en dehors ?** Sur mobile, c'est le comportement attendu.

➡️ Oui, avec un seul écouteur sur \`document\`.

---

❓ **Q3** - **Quel nom pour le fichier de tests ?**: aucune convention dans le projet.

Réponds quand tu veux.`;

/** Réponse fictive à la consigne du résumé de passation. */
const FAKE_HANDOFF_SUMMARY = [
  "## Objectif",
  "Corriger le menu mobile qui ne se ferme pas.",
  "",
  "## État actuel",
  "Le script bascule désormais la classe `open` ; un test reste à mettre à jour.",
  "",
  "## Décisions",
  "- Garder la classe `open` (les tests la vérifient déjà).",
  "",
  "## Fichiers touchés",
  "- `src/menu.js`",
  "",
  "## Prochaines étapes",
  "1. Mettre à jour `menu.test.js`.",
  "2. Vérifier sur mobile.",
].join("\n");

/** Message envoyé : ajouté au fichier, puis une réponse fictive arrive en plusieurs fois. */
function fakeReply(id: string, text: string) {
  const t = fakeTranscript(id) ?? (transcripts.set(id, []), transcripts.get(id)!);
  const next = () => (t.length ? t[t.length - 1].line + 1 : 0);
  const mode = fakeModeState(id);
  Object.assign(mode, { recorded: mode.current, line: next(), index: t.length });
  t.push(text.startsWith("/") ? { kind: "user", line: next(), uuid: `m${next()}`, text, command: true } : { kind: "user", line: next(), uuid: `m${next()}`, text, command: false });
  changed(id);
  if (text.startsWith("/")) return;
  // Consigne du hand off : le résumé de passation arrive en une réponse (voir handoff.ts).
  if (/résumé de passation/i.test(text)) {
    setTimeout(() => {
      t.push({ kind: "assistant", line: next(), uuid: `m${next()}`, text: FAKE_HANDOFF_SUMMARY });
      changed(id);
    }, 1200);
    return;
  }
  // Secours « Demander à Claude » (voir checks/ask.rs).
  if (text.includes("<project-checks>")) {
    setTimeout(() => {
      t.push({ kind: "assistant", line: next(), uuid: `m${next()}`, text: 'Le README décrit une seule commande.\n\n<project-checks>\n[{"command": "make check", "dir": "", "patterns": ["*.js"]}]\n</project-checks>' });
      changed(id);
    }, 1200);
    return;
  }
  // « grill » : une série de questions (formulaire de réponse, voir Grill.tsx).
  if (/grill/i.test(text)) {
    setTimeout(() => {
      t.push({ kind: "assistant", line: next(), uuid: `m${next()}`, text: DEMO_GRILL });
      changed(id);
    }, 400);
    return;
  }
  const first = next();
  const steps: (() => void)[] = [
    () => {
      fakeTurns.set(id, (fakeTurns.get(id) ?? 0) + 1);
      fakeReplyAt.set(id, Date.now());
      t.push({ kind: "assistant", line: next(), uuid: `m${next()}`, text: `Je m'occupe de « ${text.split("\n")[0]} ».` });
    },
    () => t.push({ kind: "tool", line: next(), uuid: `m${next()}`, id: `x${next()}`, name: "Bash", title: "ls src", detail: null, path: null, diff: null, diffTruncated: false }),
    () => {
      const tool = [...t].reverse().find((e) => e.kind === "tool")!;
      t.push({ kind: "toolResult", line: next(), toolUseId: (tool as { id: string }).id, text: "menu.js\nstyles.css", isError: false, truncated: false, size: 0, offset: 0, partial: false });
    },
    // Deuxième action du même groupe : la ligne repliée suit la dernière action en direct.
    () => t.push({ kind: "tool", line: next(), uuid: `m${next()}`, id: `x${next()}`, name: "Read", title: "C:\\Users\\moi\\Projets\\SiteVitrine\\src\\menu.js", detail: null, path: null, diff: null, diffTruncated: false }),
    () => {
      const tool = [...t].reverse().find((e) => e.kind === "tool")!;
      t.push({ kind: "toolResult", line: next(), toolUseId: (tool as { id: string }).id, text: "1\tfunction toggleMenu() {}", isError: false, truncated: false, size: 0, offset: 0, partial: false });
    },
    () => {
      t.push({ kind: "assistant", line: next(), uuid: `m${next()}`, text: "C'est fait. *Réponse fictive* du faux backend." });
      const turn = { id: Date.now(), startedAt: Date.now() - 2400, endedAt: null as number | null, prompt: text, first, last: next() - 1 };
      fakeReplyTurns.set(id, [...(fakeReplyTurns.get(id) ?? []), turn]);
      setTimeout(() => (turn.endedAt = Date.now()), 2000);
    },
  ];
  steps.forEach((s, i) =>
    setTimeout(() => {
      s();
      changed(id);
    }, 400 * (i + 1)),
  );
}

// Pied de conversation : modèle, mode de permission et consommation de la fausse
// transcription. Le mode n'est « enregistré » qu'avec le message suivant, comme dans Claude
// Code ; le faux terminal, lui, l'affiche tout de suite après Maj+Tab (« … on (shift+tab to cycle) »).
const FAKE_MODES = ["default", "acceptEdits", "plan", "auto"] as const;
const FAKE_INDICATORS: Record<string, string> = { acceptEdits: "⏵⏵ accept edits on", plan: "⏸ plan mode on", auto: "⏵⏵ auto mode on" };
/** Mode courant du faux terminal, et dernier mode écrit dans la transcription (avec sa ligne). */
const fakeModes = new Map<string, { current: string; recorded: string; line: number; index: number }>();
/** Nombre de réponses fictives (la consommation grandit à chacune). */
const fakeTurns = new Map<string, number>();
/** Heure de la dernière réponse fictive (cache de prompt « chaud » pendant 5 minutes). */
const fakeReplyAt = new Map<string, number>();

/**
 * Heure de la dernière réponse principale d'une conversation fictive : celle de la dernière
 * réponse fictive, sinon sa date de modification. Le contexte fictif dépasse 140 k jetons :
 * « Refonte de la page d'accueil » (il y a 1 h) a un cache expiré, la pastille est grise et
 * le premier envoi affiche l'alerte ; « Ouverte dans Desktop » (il y a 30 s) décompte encore.
 */
function fakeUsageAt(id: string): number | null {
  const replied = fakeReplyAt.get(id);
  if (replied) return replied;
  const s = scan.projects.flatMap((p) => p.sessions).find((x) => x.id === id);
  return s?.modifiedMs ?? null;
}

function fakeModeState(id: string) {
  let m = fakeModes.get(id);
  if (!m) fakeModes.set(id, (m = { current: "auto", recorded: "auto", line: 3, index: 1 }));
  return m;
}

/** Maj+Tab dans le faux terminal : mode suivant, affiché sous la fausse zone de saisie. */
function fakeCycleMode(key: string) {
  const m = fakeModeState(key);
  m.current = FAKE_MODES[(FAKE_MODES.indexOf(m.current as (typeof FAKE_MODES)[number]) + 1) % FAKE_MODES.length];
  const ind = FAKE_INDICATORS[m.current];
  ptyOut(key, `\r\n\x1b[2m${ind ? `${ind} (shift+tab to cycle)` : "? for shortcuts"}\x1b[0m\r\n> `);
}

function fakeMeta(id: string, from: number, t: ConversationEntry[]): ChunkMeta {
  const m = fakeModeState(id);
  const turns = fakeTurns.get(id) ?? 0;
  const fresh = from === 0;
  const recordedNow = m.index >= from;
  const cacheRead = 142_000 + turns * 9_000;
  return {
    model: fresh || turns ? "claude-opus-5-5" : null,
    modelIdentity: fresh ? { id: "claude-opus-5-5", name: "Opus 5.5" } : null,
    modelLine: fresh || turns ? 1 : null,
    modelSwitch: null,
    permissionMode: recordedNow ? m.recorded : null,
    permissionModeLine: recordedNow ? m.line : null,
    usage: fresh || from < t.length ? { inputTokens: 6, cacheCreationInputTokens: 1_850, cacheReadInputTokens: cacheRead, outputTokens: 420 } : null,
    usageAt: fresh || from < t.length ? fakeUsageAt(id) : null,
    cacheTtlMs: fresh ? 5 * 60 * 1000 : null,
    outputs: fresh ? [{ id: "msg_d1", tokens: 1_210 }, { id: "msg_d2", tokens: 3_400 }, ...Array.from({ length: turns }, (_, i) => ({ id: `msg_r${i}`, tokens: 420 }))] : from < t.length && turns ? [{ id: `msg_r${turns - 1}`, tokens: 420 }] : [],
  };
}

function fakeConversationRead(a: Record<string, unknown>) {
  const id = String(a.sessionId);
  const t = fakeTranscript(id);
  if (!t) return { exists: false, reset: false, headSkipped: false, entries: [], offset: 0, line: 0 };
  const from = Number(a.offset ?? 0);
  // Comme conversation_read : les résultats d'outils n'envoient que leur aperçu (300 caractères).
  const entries = t.slice(from).map((e) =>
    e.kind === "toolResult" ? { ...e, size: e.text.length, partial: e.text.length > 300, text: e.text.slice(0, 300) } : e,
  );
  return { exists: true, reset: false, headSkipped: false, entries, offset: t.length, line: t.length, meta: fakeMeta(id, from, t) };
}

/** Comme tool_result_read : texte complet d'un résultat, avec un petit délai (indicateur visible). */
async function fakeToolResultRead(a: Record<string, unknown>): Promise<string> {
  const r = fakeTranscript(String(a.sessionId))?.find((e) => e.kind === "toolResult" && e.toolUseId === a.toolUseId);
  if (!r || r.kind !== "toolResult") throw new Error("tool result not found");
  await new Promise((done) => setTimeout(done, 600));
  return r.text;
}

// ---- Fil d'un sous-agent (comme subagent_read) -------------------------------------------
// Le sous-agent « ag1 » de la transcription de démonstration avance à chaque lecture (deux
// entrées de plus, `conversation-changed` 1,5 s après) jusqu'à son rapport final ; les autres
// sont introuvables (« Fil du sous-agent indisponible »).

const subagentSteps = new Map<string, number>();

function demoSubagent(): ConversationEntry[] {
  const tool = (id: string, name: string, title: string): ConversationEntry => ({ kind: "tool", line: 0, uuid: null, id, name, title, detail: null, path: null, diff: null, diffTruncated: false });
  const result = (id: string, text: string, isError = false): ConversationEntry => ({ kind: "toolResult", line: 0, toolUseId: id, text, isError, truncated: false, size: text.length, offset: 0, partial: false });
  return [
    { kind: "user", line: 0, uuid: null, text: "Cherche les autres menus du site qui utilisent `classList.add('open')` et liste-les.", command: false },
    { kind: "assistant", line: 1, uuid: null, text: "Je cherche les menus dans `src/`." },
    tool("s1", "Grep", "classList.add('open')"),
    result("s1", "src/menu.js:3\nsrc/footer.js:12"),
    tool("s2", "Read", "C:\\Users\\moi\\Projets\\SiteVitrine\\src\\footer.js"),
    result("s2", "12\tfooter.classList.add('open');"),
    tool("s3", "Bash", "npm test -- footer"),
    result("s3", "Exit code 1", true),
    { kind: "assistant", line: 5, uuid: null, text: "Le pied de page a **le même défaut** que le menu." },
  ];
}

async function fakeSubagentRead(a: Record<string, unknown>) {
  const sessionId = String(a.sessionId);
  await new Promise((done) => setTimeout(done, 300));
  if (a.toolUseId !== "ag1") return { found: false, agentType: null, entries: [], headSkipped: false, finished: false, result: null };
  const key = `${sessionId}:ag1`;
  const step = subagentSteps.get(key) ?? 0;
  const all = demoSubagent();
  const shown = Math.min(all.length, 2 + step * 2);
  const finished = shown >= all.length;
  if (!finished) {
    subagentSteps.set(key, step + 1);
    setTimeout(() => changed(sessionId), 1500);
  }
  return {
    found: true,
    agentType: "Explore",
    entries: all.slice(0, shown),
    headSkipped: false,
    finished,
    result: finished ? "Deux menus concernés :\n\n- `src/menu.js` (corrigé)\n- `src/footer.js` : même `classList.add('open')`, test en échec." : null,
  };
}

// ---- Faux états des conversations (hooks) ---------------------------------------------
// Une conversation reprise attend un message ; un message la passe « en cours », puis
// elle est « à toi » (ou « action requise » si le message contient « permission » : une
// fausse boîte de permission s'affiche dans le terminal, voir fakePermission ; « question » :
// fausses questions AskUserQuestion, voir fakeQuestion).
// Deux conversations parcourent les quatre états (demoCycle) toutes les 3 s.

type FakeActivity = { state: "running" | "waiting"; kind: string; detail?: string; event?: string; request?: unknown };
const activities = new Map<string, FakeActivity & { sessionId: string; event: string; at: number }>();
const activityTimers = new Map<string, ReturnType<typeof setTimeout>>();

function setActivity(key: string, a: FakeActivity | null) {
  const full = a && { sessionId: key, event: "Mock", at: Date.now(), ...a };
  if (full) activities.set(key, full);
  else activities.delete(key);
  setTimeout(() => emit("conversation-activity", { sessionId: key, activity: full }), 0);
}

// ---- Fausses limites d'utilisation (ligne d'état) --------------------------------------
// Aucune au démarrage ; la première conversation lancée les fait apparaître, et chaque
// message fait monter la fenêtre de 5 h (orange au-delà de 80 %, rouge à partir de 95 %).
let usageLimits: { fiveHour: { usedPercentage: number; resetsAt: number } | null; sevenDay: { usedPercentage: number; resetsAt: number } | null; at: number } | null = null;

function bumpUsage() {
  const nowS = Math.floor(Date.now() / 1000);
  const five = usageLimits?.fiveHour?.usedPercentage ?? 30;
  usageLimits = {
    fiveHour: { usedPercentage: Math.min(100, five + 12), resetsAt: nowS + 2 * 3600 + 17 * 60 },
    sevenDay: { usedPercentage: (usageLimits?.sevenDay?.usedPercentage ?? 17) + 1, resetsAt: nowS + 3 * 86400 + 5 * 3600 },
    at: Date.now() - 4 * 60_000,
  };
  setTimeout(() => emit("usage-limits", usageLimits), 0);
}

// ---- Faux tableau de bord d'usage (usage_report) ----------------------------------------
// Chaque conversation fictive consomme un peu chaque jour où elle a été « active » (pseudo-
// aléatoire mais stable). « Refonte de la page d'accueil » relit beaucoup sans cache (taux de
// cache bas) ; « Moteur de règles » lance des sous-agents sur Haiku.
function fakeUsageReport(a: Record<string, unknown>): UsageReport {
  const starts = a.dayStarts as number[];
  const ends = [...starts.slice(1), Number(a.to)];
  const dayMs = 86_400_000;
  const zero = (): Tokens => ({ input: 0, cacheWrite: 0, cacheRead: 0, output: 0 });
  const add = (x: Tokens, y: Tokens) => {
    x.input += y.input;
    x.cacheWrite += y.cacheWrite;
    x.cacheRead += y.cacheRead;
    x.output += y.output;
  };
  const days: DayUsage[] = starts.map(() => ({ tokens: zero(), subagents: zero() }));
  const conversations: ConversationUsage[] = [];
  const sessions = scan.projects.flatMap((p) => p.sessions.map((s, i) => ({ p, s, n: i + 1 + p.sessions.length * 7 })));
  for (const { p, s, n } of sessions) {
    const conv: ConversationUsage = {
      sessionId: s.id, projectKey: p.key, projectPath: p.path, title: s.title, archived: false,
      tokens: zero(), subagents: zero(), models: [],
    };
    const opus = zero();
    const haiku = zero();
    const cold = s.title.startsWith("Refonte");
    const withAgents = s.title === "Moteur de règles";
    for (const [i, t] of starts.entries()) {
      if (t >= Date.now()) break;
      const seed = (n * 31 + Math.floor(t / dayMs) * 17) % 97;
      // Conversation active environ un jour sur trois (toujours le jour de sa dernière activité).
      const last = s.modifiedMs >= t && s.modifiedMs < ends[i];
      if (!last && seed % 3 !== 0) continue;
      if (s.modifiedMs < t) continue;
      const scale = 1 + (seed % 7);
      const main: Tokens = {
        input: 200 * scale,
        cacheWrite: (cold ? 180_000 : 40_000) * scale,
        cacheRead: (cold ? 300_000 : 1_400_000) * scale,
        output: 9_000 * scale,
      };
      add(opus, main);
      const day = days[i];
      add(day.tokens, main);
      if (withAgents) {
        const sub: Tokens = { input: 50 * scale, cacheWrite: 20_000 * scale, cacheRead: 600_000 * scale, output: 4_000 * scale };
        add(haiku, sub);
        add(day.tokens, sub);
        add(day.subagents, sub);
        add(conv.subagents, sub);
      }
    }
    add(conv.tokens, opus);
    add(conv.tokens, haiku);
    if (opus.cacheRead > 0) conv.models.push({ model: "claude-opus-5-5", tokens: opus });
    if (haiku.cacheRead > 0) conv.models.push({ model: "claude-haiku-5-5", tokens: haiku });
    if (conv.models.length) conversations.push(conv);
  }
  const weight = (t: Tokens) => t.input + t.cacheWrite + t.cacheRead + t.output;
  conversations.sort((x, y) => weight(y.tokens) - weight(x.tokens));
  return {
    days,
    conversations,
    filesRead: 0,
    elapsedMs: 12,
  };
}

// Contexte de chaque conversation (ligne d'état) : « Refonte de la page d'accueil » est déjà
// remplie à 72 % (suggestion de hand off) ; chaque message envoyé ajoute 9 points. Seule la
// première a une fenêtre relevée (400 k) : l'autre montre la fenêtre devinée par modèle.
const contexts = new Map<string, ContextInfo>([
  [site.sessions[0].id, { sessionId: site.sessions[0].id, usedPercentage: 72, contextWindowSize: 400_000, at: now, since: now - 3600_000 }],
  [jeu.sessions[1].id, { sessionId: jeu.sessions[1].id, usedPercentage: 35, at: now, since: now - 3600_000 }],
]);

/** Même règle que suggestions.rs (seuil réglable, paliers 80 et 90, « Ignorer » jusqu'au palier suivant). */
function fakeSuggestions() {
  const archivedIds = new Set(config.archives.map((a) => a.sessionId));
  const threshold = Math.min(rules.contextThreshold.max, Math.max(rules.contextThreshold.min, config.suggestions.contextThreshold));
  const enabled = !config.suggestions.disabled.includes("context");
  const suggestions: Suggestion[] = [];
  for (const c of enabled ? contexts.values() : []) {
    const level = [threshold, ...rules.contextTiers.filter((t) => t > threshold)].filter((t) => c.usedPercentage >= t).pop();
    if (level === undefined || archivedIds.has(c.sessionId)) continue;
    const d = config.conversations[c.sessionId]?.dismissedSuggestions?.context;
    if (d && d.level >= level && d.at >= c.since) continue;
    suggestions.push({ rule: "context", sessionId: c.sessionId, key: "context", level, since: c.since, data: { percent: Math.round(c.usedPercentage) } });
  }
  suggestions.push(...fakeHubSuggestions(archivedIds));
  suggestions.push(...fakeColdResumeSuggestions(archivedIds));
  suggestions.push(...fakeChecksSuggestions(archivedIds));
  suggestions.push(...fakeDriftSuggestions(archivedIds));
  return { contexts: [...contexts.values()], suggestions };
}

/** Dernière reprise de chaque conversation (`pty_resume`), comme `ResumeStore` (suggestions.rs). */
const fakeResumes = new Map<string, { at: number; replyAt: number; tokens: number }>();

/** Reprise d'une conversation fictive : « Refonte de la page d'accueil » (dernière réponse il y a
 *  1 h, ~144 k jetons) montre la suggestion « reprise sans cache » dès l'ouverture. */
function noteFakeResume(id: string) {
  const replyAt = fakeUsageAt(id);
  if (replyAt == null) return;
  fakeResumes.set(id, { at: Date.now(), replyAt, tokens: 6 + 1_850 + 142_000 + (fakeTurns.get(id) ?? 0) * 9_000 });
  emitSuggestions();
}

/** Même règle que `detect_cold_resume` (suggestions.rs) : cache de 5 minutes expiré à la reprise,
 *  contexte au-dessus du seuil, aucune réponse depuis, « Ignorer » jusqu'à une nouvelle réponse. */
function fakeColdResumeSuggestions(archivedIds: Set<string>): Suggestion[] {
  if (config.suggestions.disabled.includes("cache")) return [];
  const percent = config.suggestions.cacheAlertPercent;
  const out: Suggestion[] = [];
  for (const [id, r] of fakeResumes) {
    const threshold = ((contexts.get(id)?.contextWindowSize ?? 200_000) * percent) / 100;
    if (r.at - r.replyAt <= 5 * 60_000 || r.tokens <= threshold || archivedIds.has(id)) continue;
    if ((contexts.get(id)?.at ?? 0) > r.at) continue;
    if (config.conversations[id]?.dismissedSuggestions?.cache) continue;
    const d = config.conversations[id]?.dismissedSuggestions?.cold_resume;
    if (d && d.at >= r.replyAt) continue;
    out.push({ rule: "cold_resume", sessionId: id, key: "cold_resume", level: 1, since: r.replyAt, data: { tokens: r.tokens, idleMs: r.at - r.replyAt } });
  }
  return out;
}

/** Conversations où un tour a modifié du code dans un projet sans vérifications. */
const fakeProposals = new Map<string, ProjectInfo>();

/** Même règle que `detect_checks` (suggestions.rs) : liste fictive, au premier tour de toute
 *  conversation d'un projet sans réglage (tous sauf « SiteVitrine »). */
function fakeChecksSuggestions(archivedIds: Set<string>): Suggestion[] {
  if (config.suggestions.disabled.includes("checks")) return [];
  const items = [
    { command: "npm test", dir: "", patterns: ["*.ts", "*.tsx"], validated: false },
    { command: "npm run build", dir: "", patterns: ["*.ts", "*.tsx"], validated: false },
    { command: "cargo test", dir: "src-tauri", patterns: ["src-tauri/**/*.rs", "src-tauri/**/Cargo.toml"], validated: false },
  ];
  return [...fakeProposals]
    .filter(([id, p]) => !archivedIds.has(id) && !config.projects[p.key]?.checks?.items.length && !config.projects[p.key]?.checks?.dismissed)
    .map(([id, p]) => ({ rule: "checks", sessionId: id, key: "checks", level: 1, since: null, data: { projectKey: p.key, items } }));
}

/** Écarts par conversation (voir `detect_checks_drift`). `asked` : cherchés par Claude. */
const fakeDrifts = new Map<string, { project: ProjectInfo; drifts: CheckDrift[]; asked: boolean }>();

/** Écarts de « SiteVitrine » : « écart » dans un message. */
function driftsOf(project: ProjectInfo): CheckDrift[] {
  const items = config.projects[project.key]?.checks?.items ?? [];
  const next = (c: ProjectCheck, change: Partial<ProjectCheck>): ProjectCheck => ({ ...c, validated: false, ...change });
  const find = (command: string) => items.find((c) => c.validated && c.command === command);
  const [test, build] = [find("npm test"), find("npm run build")];
  return [
    ...(test ? [{ kind: "changed" as const, key: "changed-test", before: test, after: { ...test, scripts: { test: "vitest run --coverage" } } }] : []),
    ...(build ? [{ kind: "gone" as const, key: "gone-build", before: build, after: next(build, { command: "npm run build:site", scripts: { "build:site": "vite build" } }) }] : []),
    { kind: "new", key: "new-lint", before: null, after: { command: "npm run lint", dir: "", patterns: ["*.js", "*.ts"], validated: false, scripts: { lint: "eslint ." } } },
  ];
}

function fakeDriftSuggestions(archivedIds: Set<string>): Suggestion[] {
  return [...fakeDrifts].flatMap(([id, { project, drifts, asked }]) => {
    const checks = config.projects[project.key]?.checks;
    const pending = drifts.filter((d) => {
      if (!asked && (!checks?.enabled || checks.refused?.includes(d.key))) return false;
      const { before, after } = d;
      if (!before) return !checks?.items.some((c) => c.command === after?.command);
      return checks?.items.some((c) => c.command === before.command && (d.kind !== "changed" || c.scripts?.test !== after?.scripts?.test));
    });
    return pending.length === 0 || archivedIds.has(id) ? [] : [{ rule: "checks_drift", sessionId: id, key: "checks_drift", level: 1, since: null, data: { projectKey: project.key, drifts: pending, asked } }];
  });
}

// Échanges fictifs entre conversations (règle « hub ») : deux conversations hors de tout hub
// (« Créer un hub »), et une conversation qui a écrit au coordinateur du hub fictif (« Ajouter
// au hub »).
const fakeExchanges = [
  { from: site.sessions[2].id, to: jeu.sessions[2].id },
  { from: jeu.sessions[0].id, to: site.sessions[0].id },
];

/** Même règle que `detect_hub` (suggestions.rs). */
function fakeHubSuggestions(archivedIds: Set<string>): Suggestion[] {
  if (config.suggestions.disabled.includes("hub")) return [];
  const hubOfId = (id: string) => config.hubs.find((h) => !h.archived && h.members.some((m) => m.conversationId === id)) ?? null;
  const out: Suggestion[] = [];
  for (const e of fakeExchanges) {
    const [hf, ht] = [hubOfId(e.from), hubOfId(e.to)];
    if ((hf && ht && hf.id === ht.id) || archivedIds.has(e.from) || archivedIds.has(e.to)) continue;
    for (const [me, other, mine, theirs] of [
      [e.from, e.to, hf, ht],
      [e.to, e.from, ht, hf],
    ] as const) {
      const key = `hub:${other}`;
      if (config.conversations[me]?.dismissedSuggestions?.[key]) continue;
      const hub = mine ?? theirs;
      const joiner = mine ? other : theirs ? me : null;
      const leaves = mine && theirs ? theirs.name : null;
      out.push({ rule: "hub", sessionId: me, key, level: 1, since: null, data: { other, from: e.from, to: e.to, hubId: hub?.id ?? null, hubName: hub?.name ?? null, joiner, leaves } });
    }
  }
  return out;
}
const emitSuggestions = () => setTimeout(() => emit("suggestions", fakeSuggestions()), 0);

function bumpContext(key: string) {
  const prev = contexts.get(key);
  const pct = Math.min(100, (prev?.usedPercentage ?? 5) + 9);
  contexts.set(key, { sessionId: key, usedPercentage: pct, contextWindowSize: prev?.contextWindowSize, at: Date.now(), since: prev?.since ?? Date.now() });
  emitSuggestions();
}

// ---- Changements (voir src/changes.ts) : `?changes=<id>&cwd=…&title=…` ------------------
// Un dossier qui finit par « p4 » est en Perforce.
// Lignes de fin de tour : tour 1 au milieu de la réponse de démonstration, tour 4 (origine
// incertaine) à sa fin, puis un tour par réponse fictive, « photographié » 2 s après sa fin.
const fakeReplyTurns = new Map<string, { id: number; startedAt: number; endedAt: number | null; prompt: string; first: number; last: number }[]>();

function fakeChangesTurns(id: string) {
  const at = (minutes: number) => Date.now() - minutes * 60_000;
  // Grosse conversation : un tour par réponse.
  const big = transcripts.get(id);
  if (big && big.length >= 3000) {
    const starts = big.filter((e) => e.kind === "user").map((e) => e.line);
    return starts.map((line, i) => ({ id: i + 1, startedAt: at(5000 - i), endedAt: at(4999 - i), prompt: `Étape ${i + 1}`, stats: { files: 3, added: i, removed: 1, uncertain: 0 }, error: null, replyLines: [line + 1, (starts[i + 1] ?? Infinity) - 1] }));
  }
  return [
    { id: 1, startedAt: at(3000), endedAt: at(2990), prompt: "Corrige le menu, il reste ouvert quand on clique à côté", stats: { files: 2, added: 3, removed: 1, uncertain: 0 }, error: null, replyLines: [4, 8] },
    { id: 2, startedAt: at(40), endedAt: at(35), prompt: "Merci !", stats: { files: 0, added: 0, removed: 0, uncertain: 0 }, error: null, replyLines: null },
    { id: 3, startedAt: at(20), endedAt: at(10), prompt: null, stats: null, error: "Ce tour n'a pas été photographié (fictif).", replyLines: null },
    { id: 4, startedAt: at(9), endedAt: at(8), prompt: "Mets à jour les dépendances", stats: { files: 1, added: 1, removed: 1, uncertain: 1 }, error: null, replyLines: [9, 12] },
    ...(fakeReplyTurns.get(id) ?? []).map(({ first, last, ...x }) => ({ ...x, stats: { files: 4, added: 1204, removed: 2, uncertain: 2 }, error: null, replyLines: [first, last] })),
  ];
}

let fakeLoose = ["Source/Shell.cpp", "Content/Hero.uasset"].map((path) => ({ path, localPath: `C:/p4/${path}`, status: "modified" }));

/** Fichiers lus, par conversation : chemin complet → empreinte. */
const fakeRead = new Map<string, Map<string, string | null>>();

function fakeChanges(a: Record<string, unknown>) {
  if (a.turn === 3) throw new Error("Ce tour n'a pas été photographié (fictif).");
  const file = (path: string, status: string, origin: string, diff: string | undefined, more = {}) => ({ path, status, origin, binary: diff === undefined, diff, wsOnly: false, externalDiff: false, folded: null, ...more });
  const files = [
    file("src/menu.ts", "modified", "tools", "--- a/src/menu.ts\n+++ b/src/menu.ts\n@@ -1,3 +1,4 @@\n export function close() {\n-  open = false;\n+  open = null;\n+  redraw();\n }\n", { externalDiff: true }),
    file("src/nouveau.ts", "added", "tools", "--- /dev/null\n+++ b/src/nouveau.ts\n@@ -0,0 +1 @@\n+export {};\n"),
    file("src/style.ts", "modified", "tools", "--- a/src/style.ts\n+++ b/src/style.ts\n@@ -1 +1 @@\n-  gap: 1\n+\tgap: 1\n", { folded: "whitespace", ...(a.ignoreWs ? { wsOnly: true, view: "--- a/src/style.ts\n+++ b/src/style.ts\n" } : {}) }),
    file("logo.png", "added", "uncertain", undefined),
    file("src/schema.ts", "modified", "uncertain", "--- a/src/schema.ts\n+++ b/src/schema.ts\n@@ -1,2 +1,2 @@\n // @generated\n-export type A = 1;\n+export type A = 2;\n", { folded: "generated" }),
    file("package-lock.json", "modified", "uncertain", "--- a/package-lock.json\n+++ b/package-lock.json\n@@ -1 +1 @@\n-1\n+2\n", { folded: "lock" }),
  ];
  // Empreinte fictive : le chemin. `src/nouveau.ts` a changé depuis sa lecture.
  const marks = fakeRead.get(String(a.sessionId));
  const all = files.map((f) => ({ ...f, fingerprint: f.path, read: marks?.get(`C:/fictif/${f.path}`) ?? (f.path === "src/nouveau.ts" ? "avant" : null) }));
  const ofTurn = files.slice(0, 2).map((f) => ({ ...f, fingerprint: null, read: null }));
  return { root: "C:/fictif", files: a.turn === 2 ? [] : a.turn === 1 ? ofTurn : all, gone: a.turn || /p4$/i.test(String(a.path)) ? [] : ["C:/fictif/.claude/worktrees/ancien"] };
}

/** Deux appels pour un bloc, un sous-agent, et un changement par le shell (demande seule). */
const fakeReasons: Record<string, ChangeBlock[]> = {
  "src/menu.ts": [
    {
      old: [2, 2],
      new: [2, 3],
      reasons: [
        { request: { text: "Redessine aussi le menu", handoff: false }, said: "J'appelle `redraw()` après la fermeture.", subagent: false, place: { line: 6, uuid: null } },
        { request: { text: "Corrige le menu, il reste ouvert quand on clique à côté", handoff: false }, said: null, subagent: false, place: { line: 0, uuid: null } },
      ],
    },
  ],
  "src/nouveau.ts": [{ old: null, new: [1, 1], reasons: [{ request: { text: "Corrige le menu", handoff: false }, said: "Je crée le module.", subagent: true, place: { line: 4, uuid: null } }] }],
  "package-lock.json": [{ old: [1, 1], new: [1, 1], reasons: [{ request: { text: "Mets à jour les dépendances", handoff: false }, said: null, subagent: false, place: { line: 9, uuid: null } }] }],
};

/** Fils de commentaire (src/changeThreads.ts) : gardés en mémoire, réponse fictive. */
const fakeThreads = new Map<string, ReviewThread[]>();

function fakeChangesThreads(cmd: string, a: Record<string, unknown>) {
  const id = String(a.sessionId);
  const list = fakeThreads.get(id) ?? [];
  if (cmd === "changes_threads" || cmd === "changes_reanchor") return list;
  if (cmd === "changes_thread_prompt") return `[Changements #${a.threadId}] Commentaire fictif`;
  const say = (speaker: "user" | "author", text: unknown) => ({ speaker, text: String(text), at: Date.now() });
  const patch = (f: (th: ReviewThread) => ReviewThread) => list.map((th) => (th.id === a.threadId ? f(th) : th));
  const publish = (next: ReviewThread[]) => {
    fakeThreads.set(id, next);
    void emit("changes-threads", { sessionId: id, threads: next });
    return next;
  };
  if (cmd === "changes_add_comment") {
    const threadId = `c${list.length + 1}`;
    const lines = a.lines as { range: [number, number]; text: string[] } | null;
    const thread: ReviewThread = {
      id: threadId, file: String(a.file), lines: lines?.range ?? null, anchor: lines?.text, severity: null, status: "open",
      resolutionProposed: false, messages: [say("user", a.text)], pendingForAuthor: true, pendingForReviewer: false, question: !!a.question,
    };
    return { threads: publish([...list, thread]), threadId };
  }
  if (cmd === "changes_reply") publish(patch((th) => ({ ...th, status: "open", pendingForAuthor: true, messages: [...th.messages, say("user", a.text)] })));
  if (cmd === "changes_set_resolved") publish(patch((th) => ({ ...th, status: a.resolved ? "resolved" : "open" })));
  if (cmd === "changes_thread_reply_read") {
    publish(
      patch((th) => {
        const asked = !!th.question && th.messages.length === 1;
        const text = asked ? "Pour éviter un double appel (explication **fictive**)." : "C'est corrigé (réponse **fictive**).";
        return { ...th, pendingForAuthor: false, resolutionProposed: !asked, messages: [...th.messages, say("author", text)] };
      }),
    );
    return true;
  }
  return null;
}

// ---- Review (voir src/modules/review/) : `?review=<auteur>`, tout identifiant convient ----
// Un auteur qui finit par « p4 » est en Perforce, par « 30 » a une trentaine de fils de plus. Des fils de chaque gravité et de chaque état ;
// « répond… » et « en attente » s'obtiennent en répondant à un ou plusieurs fils. La review n'existe
// que dans cette fenêtre : la fenêtre principale (`recoverOrphanLoops`) n'en voit aucune.
const reviewAuthor = new URLSearchParams(window.location.search).get("review");
let fakeReview: Review | null = reviewAuthor ? makeFakeReview(reviewAuthor) : null;

function makeFakeReview(authorId: string): Review {
  const thread = (id: string, severity: ReviewThread["severity"], file: string, lines: ReviewThread["lines"], texts: string[], more: Partial<ReviewThread> = {}): ReviewThread => ({
    id, file, lines, severity, status: "open", resolutionProposed: false, pendingForAuthor: false, pendingForReviewer: false,
    // Celui qui ouvre le fil, puis l'auteur, à tour de rôle.
    messages: texts.map((text, i) => ({ speaker: i % 2 ? "author" : id.startsWith("c") ? "user" : "reviewer", text, at: now - (texts.length - i) * 60_000 })),
    ...more,
  });
  return {
    authorId, reviewerId: "reviewer-fictif", cwd: /p4$/i.test(authorId) ? "C:/fictif/p4" : "C:/fictif", projectKey: site.key,
    change: /p4$/i.test(authorId) ? "1234" : null, phase: "diff", stopReason: "maxIterations", iteration: 3, maxIterations: 3,
    threads: [
      thread("r1", "blocking", "src/panier.ts", [4, 4], ["**Régression** : `l.quantite` peut être `undefined` pour un panier enregistré avant cette version, et le total vaut alors `NaN`.\n\n- relire les anciens paniers\n- ou prendre `1` par défaut"]),
      thread("r2", "suggestion", "src/panier.ts", [5, 5], ["Une remise trop grande est ignorée **sans rien dire** : mieux vaut la refuser à la saisie.", "La saisie la refuse déjà, ce test n'est qu'une sécurité.", "Alors un commentaire le dirait."]),
      thread("r3", "nit", "src/panier.ts", [6, 6], ["`arrondir` pourrait prendre le nombre de décimales."]),
      thread("c1", null, "src/panier.ts", [9, 11], ["Pourquoi ne pas appeler `total()` ici ?", "Un panier vide n'a pas de total à recalculer."]),
      thread("r4", "blocking", "src/panier.ts", [14, 14], ["`estVide` ne compte pas les lignes de quantité nulle.", "Corrigé."], { status: "resolved" }),
      thread("r5", "blocking", "src/panier.ts", [40, 42], ["Cette boucle ne se termine pas si le panier est vide."], { status: "obsolete" }),
      thread("r6", "suggestion", "src/panier.test.ts", null, ["Il manque un test pour une remise négative."]),
      thread("r7", "blocking", "src/panier.test.ts", [2, 3], ["Ce test passe même sans la correction.", "Il vérifie maintenant la quantité."], { resolutionProposed: true }),
      thread("r9", "suggestion", "yarn.lock", [1, 1], ["Deux fichiers de lock : lequel fait foi ?"]),
      thread("r8", "nit", "src/ancien.ts", [1, 1], ["Fichier à supprimer ?"]),
      ...(authorId.endsWith("30") ? Array.from({ length: 30 }, (_, i) => thread(`r${i + 10}`, (["nit", "suggestion", "blocking"] as const)[i % 3], "src/panier.ts", [(i % 16) + 1, (i % 16) + 1], [`Remarque fictive numéro ${i + 1}, assez longue pour être coupée dans la liste.`])) : []),
    ],
    nextRemark: 40, nextComment: 2, snapshot: 3, approvedSnapshot: null, commitMessage: "Panier : quantités et remise", startedAt: now - 3600_000, updatedAt: now,
  };
}

const fakeReviewFiles = [
  { path: "logo.png", status: "added", diff: undefined },
  {
    path: "src/panier.ts",
    status: "modified",
    diff: `@@ -1,11 +1,16 @@
 import { arrondir } from "./nombres";
 
-export function total(lignes: Ligne[]): number {
-  let somme = 0;
-  for (const l of lignes) somme += l.prix;
-  return somme;
+export function total(lignes: Ligne[], remise = 0): number {
+  const brut = lignes.reduce((somme, l) => somme + l.prix * l.quantite, 0);
+  if (remise > brut) return 0;
+  return arrondir(brut - remise);
 }
 
+export function vider(panier: Panier): void {
+  panier.lignes.length = 0;
+  enregistrer(panier);
+}
+
 export function estVide(lignes: Ligne[]): boolean {
   return lignes.length === 0;
 }
`,
  },
  { path: "src/schema.ts", status: "modified", diff: "@@ -1,2 +1,2 @@\n // @generated\n-export type A = 1;\n+export type A = 2;\n", folded: "generated" },
  { path: "src/style.ts", status: "modified", diff: "@@ -1 +1 @@\n-  gap: 1\n+\tgap: 1\n", folded: "whitespace" },
  {
    path: "src/panier.test.ts",
    status: "modified",
    diff: '@@ -1,4 +1,5 @@\n it("calcule le total", () => {\n-  expect(total([{ prix: 2 }])).toBe(2);\n+  const lignes = [{ prix: 2, quantite: 3 }];\n+  expect(total(lignes)).toBe(6);\n });\n \n',
  },
  { path: "docs/panier.md", status: "added", diff: "@@ -0,0 +1,3 @@\n+# Panier\n+\n+Le total tient compte des quantités et de la remise.\n" },
  { path: "package-lock.json", status: "modified", diff: "@@ -1 +1 @@\n-1\n+2\n", folded: "lock" },
  { path: "yarn.lock", status: "modified", diff: "@@ -1 +1 @@\n-1\n+2\n", folded: "lock" },
].map((f) => ({ folded: null, ...f, binary: f.diff === undefined, wsOnly: false, externalDiff: false, fingerprint: f.path }));
/** Fichiers lus dans la review ; `docs/panier.md` a changé depuis. */
const fakeReviewRead = new Map<string, string | null>([["docs/panier.md", "avant"]]);

function fakeReviewCommand(cmd: string, a: Record<string, unknown>) {
  if (cmd === "review_list") return fakeReview ? [fakeReview] : [];
  if (cmd === "review_changed_since_approval") return [];
  if (!fakeReview) return null;
  const update = (more: Partial<Review>) => {
    fakeReview = { ...fakeReview!, ...more, updatedAt: Date.now() };
    void emit("review-changed", fakeReview);
    return fakeReview;
  };
  const say = (speaker: "user" | "author", text: unknown) => ({ speaker, text: String(text), at: Date.now() });
  const patch = (f: (th: ReviewThread) => Partial<ReviewThread>) => update({ threads: fakeReview!.threads.map((th) => (th.id === a.threadId ? { ...th, ...f(th) } : th)) });
  switch (cmd) {
    case "review_get":
    case "review_reanchor":
      return fakeReview;
    case "review_set_read":
      fakeReviewRead.set(String(a.file), a.fingerprint as string | null);
      return null;
    case "review_add_comment": {
      const threadId = `c${fakeReview.nextComment}`;
      const thread: ReviewThread = {
        id: threadId, file: String(a.file), lines: a.lines as ReviewThread["lines"], severity: null, status: "open",
        resolutionProposed: false, messages: [say("user", a.text)], pendingForAuthor: true, pendingForReviewer: false,
      };
      return { review: update({ threads: [...fakeReview.threads, thread], nextComment: fakeReview.nextComment + 1 }), threadId };
    }
    case "review_reply":
      return patch((th) => ({ status: th.status === "resolved" ? "open" : th.status, resolutionProposed: false, pendingForAuthor: true, messages: [...th.messages, say("user", a.text)] }));
    case "review_set_resolved":
      return patch((th) => ({ status: a.resolved ? "resolved" : "open", resolutionProposed: !!a.resolved && th.resolutionProposed }));
    case "review_thread_prompt":
      return `[Review #${a.threadId}] Commentaire fictif`;
    case "review_thread_reply_read":
      patch((th) => ({ pendingForAuthor: false, resolutionProposed: true, messages: [...th.messages, say("author", "C'est corrigé (réponse **fictive**).")] }));
      return true;
    case "review_commit_request":
      return "Message de commit fictif ?";
    case "review_commit_read":
      return update({ commitMessage: "Panier : quantités et remise (fictif)" });
    case "review_set_commit_message":
      return update({ commitMessage: String(a.message) });
    case "review_set_change":
      return update({ change: String(a.change) });
    case "review_approve":
      return { review: update({ phase: "approved" }), output: "" };
    default:
      return null;
  }
}

// ---- Vérifications de fin de tour (voir src/checks.ts) ----------------------------------
// Chaque tour d'une conversation de « SiteVitrine » lance deux commandes fictives, alternativement
// en échec (premier tour) et réussies. « introuvable » dans le message : commande à corriger.
// Correction automatique : l'échec du premier tour est corrigé au premier envoi ; « insoluble »
// dans le message va au nombre maximal d'envois, « étranger » finit sur un tour sans modification.
// « écart » : script modifié, commande disparue et commande nouvelle, proposés sans rien lancer.
const fakeChecks = new Map<string, TurnChecks>();
const fakeChecksTimers = new Map<string, ReturnType<typeof setTimeout>>();
let fakeChecksRuns = 0;
/** Dernier message de l'utilisateur, par conversation : il décide du sort des corrections. */
const fakeChecksAsked = new Map<string, string>();

function setFakeChecks(key: string, c: TurnChecks | null) {
  if (c) fakeChecks.set(key, c);
  else fakeChecks.delete(key);
  setTimeout(() => emit("turn-checks-changed", { sessionId: key, checks: c }), 0);
}

function stopFakeChecks(key: string) {
  clearTimeout(fakeChecksTimers.get(key));
  const c = fakeChecks.get(key);
  if (c?.state === "running")
    setFakeChecks(key, { ...c, state: "cancelled", results: c.results.map((r) => (r.state === "running" || r.state === "pending" ? { ...r, state: "cancelled" } : r)) });
}

function fakeTurnChecks(key: string, line: string) {
  const prefs = config.projects[site.key]?.checks;
  const items = prefs?.enabled ? prefs.items.filter((c) => c.validated) : [];
  if (items.length === 0 || fakePtys.get(key)?.cwd !== site.path) {
    setTimeout(() => emit("turn-unchecked", { sessionId: key, at: Date.now(), changed: true }), 200);
    return;
  }
  if (line.includes("écart")) {
    fakeDrifts.set(key, { project: site, drifts: driftsOf(site), asked: false });
    return;
  }
  const correction = line.startsWith("Vérifications lancées par l'app");
  if (!correction) fakeChecksAsked.set(key, line);
  const asked = fakeChecksAsked.get(key) ?? "";
  if (correction && asked.includes("étranger")) {
    setTimeout(() => emit("turn-unchecked", { sessionId: key, at: Date.now(), changed: false }), 200);
    return;
  }
  const fails = /insoluble|étranger/.test(asked) || (!correction && fakeChecksRuns++ % 2 === 0);
  const missing = line.includes("introuvable");
  const at = Date.now();
  const results: TurnCheckResult[] = items.map((c) => ({ command: c.command, dir: c.dir, state: "pending", code: null, output: "" }));
  const step = (i: number) => {
    if (i > 0) {
      const last = i === results.length;
      if (last && missing) results[i - 1] = { ...results[i - 1], state: "notRunnable", code: 1, output: 'npm error Missing script: "build"' };
      else if (i === 1 && fails) results[0] = { ...results[0], state: "failed", code: 1, output: "FAIL src/menu.test.js\n  × ouvre le menu\n    AssertionError: expected false to be true\n\nTests  1 failed | 11 passed (12)" };
      else results[i - 1] = { ...results[i - 1], state: "passed", code: 0 };
      if (last) return setFakeChecks(key, { sessionId: key, at, state: fails || missing ? "failed" : "passed", results: [...results] });
    }
    results[i] = { ...results[i], state: "running" };
    setFakeChecks(key, { sessionId: key, at, state: "running", results: [...results] });
    fakeChecksTimers.set(key, setTimeout(() => step(i + 1), 2500));
  };
  step(0);
}

function fakeTurn(key: string, line: string) {
  stopFakeChecks(key);
  if (fakeChecks.has(key) && fakeChecks.get(key)?.state !== "failed") setFakeChecks(key, null);
  bumpUsage();
  bumpContext(key);
  clearTimeout(activityTimers.get(key));
  setActivity(key, { state: "running", kind: "prompt" });
  // Indicateur de Claude Code pendant le tour (bandeau d'activité) : redessiné toutes les
  // 250 ms, sans jetons au début, puis effacé à la fin du tour.
  const glyphs = ["·", "✢", "✳", "✶", "✻", "✽"];
  let frame = 0;
  const spinner = setInterval(() => {
    // Tour terminé autrement (Échap, /exit, nouveau message) : l'indicateur s'arrête.
    if (!fakePtys.has(key) || activities.get(key)?.state !== "running" || activityTimers.get(key) !== turnTimer) return clearInterval(spinner);
    const s = Math.floor(frame / 4);
    const tokens = frame < 4 ? "" : ` · ↓ ${(frame * 0.15).toFixed(1)}k tokens`;
    ptyOut(key, `\r\x1b[2K\x1b[38;5;174m${glyphs[frame % glyphs.length]}\x1b[39m Pondering… \x1b[2m(${s}s${tokens} · esc to interrupt)\x1b[22m`);
    frame++;
  }, 250);
  const turnTimer = setTimeout(() => {
    clearInterval(spinner);
    if (!fakePtys.has(key)) return;
    if (line.includes("permission")) return fakePermission(key, line);
    if (line.includes("question")) return fakeQuestion(key, line);
    ptyOut(key, "\r\x1b[2K> ");
    setActivity(key, { state: "waiting", kind: "turn" });
    fakeTurnChecks(key, line);
    const owner = scan.projects.find((p) => p.path === fakePtys.get(key)?.cwd);
    if (owner) fakeProposals.set(key, owner);
    emitSuggestions();
  }, 5000);
  activityTimers.set(key, turnTimer);
}

// ---- Fausse demande de permission (carte de permission, ADR 0008) ----------------------
// Un message contenant « permission » finit sur une demande : Bash par défaut, « edit »,
// « write », « web » ou « mcp » dans le message pour les autres outils, « inconnue » pour une
// boîte que l'app ne sait pas lire (repli sur le terminal). Le faux terminal dessine la boîte
// de Claude Code et réagit aux touches : flèches, Entrée (Oui : le tour continue ; Non : retour
// à la saisie, sans hook, comme Claude Code), Échap (refus).

const FAKE_RULE = "─".repeat(72);
const fakePermissions = new Map<string, { head: string[]; question: string; options: string[]; selected: number; unknown: boolean }>();

function fakePermissionRequest(line: string, cwd: string): { tool: string; input: Record<string, unknown>; head: string[]; question: string; options: string[] } {
  const no = "No, and tell Claude what to do differently (esc)";
  if (/edit/i.test(line))
    return {
      tool: "Edit",
      input: {
        file_path: `${cwd}\\src\\menu.js`,
        old_string: 'function toggleMenu() {\n  menu.classList.toggle("open");\n}',
        new_string: 'function toggleMenu() {\n  menu.classList.toggle("is-open");\n  button.setAttribute("aria-expanded", menu.classList.contains("is-open"));\n}',
      },
      head: [" Edit file", " src\\menu.js", '   -  menu.classList.toggle("open");', '   +  menu.classList.toggle("is-open");'],
      question: "Do you want to make this edit to menu.js?",
      options: ["Yes", "Yes, allow all edits during this session (shift+tab)", no],
    };
  if (/write/i.test(line))
    return {
      tool: "Write",
      input: { file_path: `${cwd}\\NOTES.md`, content: "# Notes\n\n- Menu mobile corrigé\n- Tests à relancer\n" },
      head: [" Create file", " NOTES.md"],
      question: "Do you want to create NOTES.md?",
      options: ["Yes", "Yes, allow all edits during this session (shift+tab)", no],
    };
  if (/web/i.test(line))
    return {
      tool: "WebFetch",
      input: { url: "https://developer.mozilla.org/fr/docs/Web/API/Element/classList", prompt: "Comment fonctionne toggle ?" },
      head: [" Fetch", "", "   https://developer.mozilla.org/fr/docs/Web/API/Element/classList", "   Claude wants to fetch content from developer.mozilla.org"],
      question: "Do you want to allow Claude to fetch this content?",
      options: ["Yes", "Yes, and don't ask again for developer.mozilla.org", no],
    };
  if (/mcp/i.test(line))
    return {
      tool: "mcp__github__create_issue",
      input: { owner: "moi", repo: "site-vitrine", title: "Menu mobile cassé", labels: ["bug"] },
      head: [" Tool use", "", '   github - create_issue(owner: "moi", repo: "site-vitrine", title: "Menu mobile cassé") (MCP)'],
      question: "Do you want to proceed?",
      options: ["Yes", `Yes, and don't ask again for github - create_issue commands in ${cwd}`, no],
    };
  return {
    tool: "Bash",
    input: { command: "npm test -- --run menu", description: "Lance les tests du menu" },
    head: [" Bash command", "", "   npm test -- --run menu", "   Lance les tests du menu"],
    question: "Do you want to proceed?",
    options: ["Yes", `Yes, and don't ask again for npm test commands in ${cwd}`, no],
  };
}

function drawFakePermission(key: string) {
  const p = fakePermissions.get(key);
  if (!p) return;
  const opts = p.unknown
    ? ["  [o] Oui    [n] Non    (format inconnu : l'app remonte le terminal)"]
    : p.options.map((o, i) => `${i === p.selected ? " ❯ " : "   "}${i + 1}. ${o}`);
  ptyOut(key, "\x1b[2J\x1b[H" + [FAKE_RULE, ...p.head, "", ` ${p.question}`, ...opts, ""].join("\r\n"));
}

function fakePermission(key: string, line: string) {
  const r = fakePermissionRequest(line, fakePtys.get(key)?.cwd ?? "C:\\Projets");
  const unknown = /inconnue/i.test(line);
  fakePermissions.set(key, { head: r.head, question: r.question, options: unknown ? ["Oui", "Non"] : r.options, selected: 0, unknown });
  drawFakePermission(key);
  setActivity(key, {
    state: "waiting",
    kind: "permission",
    event: "PermissionRequest",
    detail: r.tool,
    request: { toolName: r.tool, toolInput: r.input, toolUseId: `toolu_${Date.now()}` },
  });
}

/** Touches envoyées pendant une fausse demande de permission. */
function fakePermissionKeys(key: string, data: string): void {
  const p = fakePermissions.get(key)!;
  if (p.unknown && /^[on]$/i.test(data)) return fakePermissionKeys(key, data.toLowerCase() === "o" ? "1" : "2");
  if (data === "\x1b[A" || data === "\x1b[B") {
    p.selected = Math.max(0, Math.min(p.options.length - 1, p.selected + (data === "\x1b[A" ? -1 : 1)));
    return drawFakePermission(key);
  }
  // Flèches puis Entrée dans un seul envoi (carte de permission).
  const moves = data.match(/\x1b\[[AB]/g) ?? [];
  if (moves.length && data.endsWith("\r")) {
    moves.forEach((m) => fakePermissionKeys(key, m));
    return fakePermissionKeys(key, "\r");
  }
  const chosen = data === "\r" ? p.selected : data === "\x1b" ? p.options.length - 1 : /^[1-9]$/.test(data) ? Number(data) - 1 : -1;
  if (chosen < 0 || chosen >= p.options.length) return;
  fakePermissions.delete(key);
  if (/^(no|non)\b/i.test(p.options[chosen])) {
    // Refus : Claude Code attend la consigne (aucun hook, l'état reste « action requise »).
    ptyOut(key, "\x1b[2J\x1b[H  ⎿  Interrupted · What should Claude do instead?\r\n\r\n> ");
    return;
  }
  ptyOut(key, "\x1b[2J\x1b[H\x1b[2m(permission accordée)\x1b[0m\r\n");
  setActivity(key, { state: "running", kind: "tool", event: "PostToolUse" });
  const timer = setTimeout(() => {
    if (!fakePtys.has(key)) return;
    ptyOut(key, "\r\x1b[2K> ");
    setActivity(key, { state: "waiting", kind: "turn" });
  }, 1500);
  activityTimers.set(key, timer);
}

// ---- Fausse question AskUserQuestion (carte de questions, ticket 13) -------------------
// Un message contenant « question » finit sur deux questions (choix unique, puis choix
// multiple) et l'écran de validation ; « question simple » : une seule question, sans écran de
// validation ; « question inconnue » : écran que l'app ne sait pas lire (repli sur le terminal).
// Le faux terminal réagit aux touches comme Claude Code (reconstitué) : flèches, Tab, Entrée
// (choisit ; coche en choix multiple, « Next » valide), Espace (coche), texte tapé sur la ligne
// « Type something. », Échap (refus : retour à la saisie, sans hook).

interface FakeAsk {
  questions: { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }[];
  tab: number;
  cursor: number;
  checked: Set<number>[];
  other: string[];
  answered: (string | null)[];
  unknown: boolean;
}
const fakeAsks = new Map<string, FakeAsk>();

function fakeAskRows(a: FakeAsk, qi: number): string[] {
  const q = a.questions[qi];
  return [...q.options.map((o) => o.label), a.other[qi] || "Type something.", ...(q.multiSelect ? ["Next"] : [])];
}

function drawFakeQuestion(key: string) {
  const a = fakeAsks.get(key);
  if (!a) return;
  const review = a.questions.length > 1;
  const tabs = " ←  " + a.questions.map((q, i) => `${a.answered[i] != null ? "☒" : "☐"} ${q.header}`).join("  ") + "  ✔ Submit  →";
  const cur = (i: number) => (i === a.cursor ? " ❯ " : "   ");
  let body: string[];
  if (a.unknown) body = [" Quel cadre utiliser ?", "", "  [r] React   [v] Vue   (format inconnu : l'app remonte le terminal)"];
  else if (a.tab === a.questions.length)
    body = [
      " Review your answers",
      "",
      ...a.questions.flatMap((q, i) => [`  ● ${q.question}`, `    → ${a.answered[i] ?? "(sans réponse)"}`]),
      "",
      " Ready to submit your answers?",
      "",
      `${cur(0)}1. Submit answers`,
      `${cur(1)}2. Cancel`,
    ];
  else {
    const q = a.questions[a.tab];
    body = [` ${q.question}`, ""];
    fakeAskRows(a, a.tab).forEach((l, i) => {
      const box = q.multiSelect && i <= q.options.length ? `[${a.checked[a.tab].has(i) ? "✔" : " "}] ` : "";
      body.push(`${cur(i)}${i + 1}. ${box}${l}`);
      const d = q.options[i]?.description;
      if (d) body.push(`      ${d}`);
    });
    body.push("", " Enter to select · Tab/Arrow keys to navigate · Esc to cancel");
  }
  ptyOut(key, "\x1b[2J\x1b[H" + [FAKE_RULE, ...(review ? [tabs, ""] : []), ...body, ""].join("\r\n"));
}

function fakeQuestion(key: string, line: string) {
  const questions: FakeAsk["questions"] = [
    {
      question: "Quel cadre utiliser pour le menu mobile ?",
      header: "Cadre",
      multiSelect: false,
      options: [
        { label: "Vanilla JS", description: "Aucune dépendance, comme le reste du site" },
        { label: "Alpine.js", description: "Quelques attributs dans le HTML" },
        { label: "React", description: "Plus lourd, utile si le site grossit" },
      ],
    },
  ];
  if (!/simple/i.test(line))
    questions.push({
      question: "Quels tests ajouter ?",
      header: "Tests",
      multiSelect: true,
      options: [
        { label: "Unitaires (Vitest)", description: "" },
        { label: "Bout en bout (Playwright)", description: "Plus lent, mais teste le vrai navigateur" },
        { label: "Accessibilité (axe)", description: "" },
      ],
    });
  const a: FakeAsk = {
    questions,
    tab: 0,
    cursor: 0,
    checked: questions.map(() => new Set()),
    other: questions.map(() => ""),
    answered: questions.map(() => null),
    unknown: /inconnue/i.test(line),
  };
  fakeAsks.set(key, a);
  drawFakeQuestion(key);
  setActivity(key, {
    state: "waiting",
    kind: "question",
    event: "PermissionRequest",
    detail: "AskUserQuestion",
    request: { toolName: "AskUserQuestion", toolInput: { questions }, toolUseId: `toolu_${Date.now()}` },
  });
}

/** Questions fermées : refus (Échap) ou réponses envoyées. */
function endFakeQuestion(key: string, submitted: boolean) {
  const a = fakeAsks.get(key)!;
  fakeAsks.delete(key);
  if (!submitted) {
    ptyOut(key, "\x1b[2J\x1b[H  ⎿  User declined to answer questions\r\n\r\n> ");
    return;
  }
  const summary = a.questions.map((q, i) => `· ${q.header} → ${a.answered[i]}`).join("\r\n");
  ptyOut(key, `\x1b[2J\x1b[H\x1b[2m(réponses reçues)\x1b[0m\r\n${summary}\r\n`);
  setActivity(key, { state: "running", kind: "tool", event: "PostToolUse", detail: "AskUserQuestion" });
  const timer = setTimeout(() => {
    if (!fakePtys.has(key)) return;
    ptyOut(key, "\r\x1b[2K> ");
    setActivity(key, { state: "waiting", kind: "turn" });
  }, 1500);
  activityTimers.set(key, timer);
}

/** Une touche pendant une fausse question. */
function fakeQuestionKey(key: string, k: string): void {
  const a = fakeAsks.get(key);
  if (!a) return;
  if (k === "\x1b") return endFakeQuestion(key, false);
  if (a.unknown) {
    if (/^[rv]$/i.test(k)) {
      a.answered[0] = /r/i.test(k) ? "React" : "Vue";
      return endFakeQuestion(key, true);
    }
    return;
  }
  const review = a.questions.length > 1;
  const onReview = a.tab === a.questions.length;
  const q = a.questions[a.tab];
  const n = onReview ? 2 : fakeAskRows(a, a.tab).length;
  const otherRow = q ? q.options.length : -1;
  const advance = () => {
    a.tab++;
    a.cursor = 0;
    if (!review && a.tab >= a.questions.length) return endFakeQuestion(key, true);
    drawFakeQuestion(key);
  };
  const toggle = (i: number) => {
    const set = a.checked[a.tab];
    if (set.has(i)) set.delete(i);
    else set.add(i);
  };
  if (k === "\x1b[A" || k === "\x1b[B") a.cursor = Math.max(0, Math.min(n - 1, a.cursor + (k === "\x1b[A" ? -1 : 1)));
  else if (k === "\t" || k === "\x1b[C") {
    a.tab = Math.min(a.questions.length - (review ? 0 : 1), a.tab + 1);
    a.cursor = 0;
  } else if (k === "\x1b[D") {
    a.tab = Math.max(0, a.tab - 1);
    a.cursor = 0;
  } else if (k === "\r") {
    if (onReview) {
      if (a.cursor === 0) return endFakeQuestion(key, true);
      return endFakeQuestion(key, false);
    }
    if (!q.multiSelect) {
      if (a.cursor === otherRow && !a.other[a.tab]) return;
      a.answered[a.tab] = a.cursor === otherRow ? a.other[a.tab] : q.options[a.cursor].label;
      return advance();
    }
    if (a.cursor === otherRow + 1) {
      const labels = [...a.checked[a.tab]].sort().map((i) => q.options[i]?.label ?? a.other[a.tab]);
      if (!labels.length) return;
      a.answered[a.tab] = labels.join(", ");
      return advance();
    }
    toggle(a.cursor);
  } else if (k === " " && q?.multiSelect && a.cursor !== otherRow) toggle(a.cursor);
  else if (q && a.cursor === otherRow) {
    if (k === "\x7f") a.other[a.tab] = a.other[a.tab].slice(0, -1);
    else if (k >= " ") a.other[a.tab] += k;
    if (q.multiSelect) {
      if (a.other[a.tab]) a.checked[a.tab].add(otherRow);
      else a.checked[a.tab].delete(otherRow);
    }
  } else return;
  drawFakeQuestion(key);
}

/** Touches envoyées pendant une fausse question, une à une (flèches, texte tapé…). */
function fakeQuestionKeys(key: string, data: string): void {
  for (const k of data.match(/\x1b\[[A-D]|[\s\S]/g) ?? []) fakeQuestionKey(key, k);
}

/** Aperçu d'un appel d'outil (différence de code simplifiée : lignes retirées puis ajoutées). */
function fakeToolPreview(a: Record<string, unknown>) {
  const input = (a.input ?? {}) as Record<string, string | undefined>;
  const lines = (s: string | undefined) => (s ? s.split("\n") : []);
  const diff =
    a.name === "Edit"
      ? [...lines(input.old_string).map((text) => ({ op: "-", text })), ...lines(input.new_string).map((text) => ({ op: "+", text }))]
      : a.name === "Write"
        ? lines(input.content).map((text) => ({ op: "+", text }))
        : null;
  return { kind: "tool", line: 0, uuid: null, id: "", name: a.name, title: input.file_path ?? "", detail: null, path: input.file_path ?? null, diff, diffTruncated: false };
}

// Les quatre états : en cours, action requise (permission, question, erreur), à toi, fermée (null).
const demoCycle: (FakeActivity | null)[] = [
  { state: "running", kind: "tool", detail: "Edit" },
  { state: "waiting", kind: "permission", detail: "Bash" },
  { state: "running", kind: "tool", detail: "Bash" },
  { state: "waiting", kind: "turn" },
  { state: "waiting", kind: "question", detail: "AskUserQuestion" },
  { state: "waiting", kind: "error", detail: "rate_limit" },
  { state: "waiting", kind: "turn", event: "Notification", detail: "idle_prompt" },
  null,
];

function startDemoActivity() {
  // Identifiants uniques (ceux de SiteVitrine et JeuDeCartes se recoupent dans ce faux jeu de données).
  const ids = [site.sessions.find((s) => s.worktree?.exists)!.id, scan.projects[2].sessions[0].id];
  ids.forEach((id) => fakePtys.set(id, { cwd: "C:\\Users\\moi\\Projets", line: "" }));
  let step = 0;
  const tick = () => {
    ids.forEach((id, i) => fakePtys.has(id) && setActivity(id, demoCycle[(step + i) % demoCycle.length]));
    step++;
  };
  tick();
  setInterval(tick, 3000);
}

/** Fichiers fictifs du dossier d'une conversation (menu `@…` de la zone de saisie). */
function fakeFiles(): FileList {
  const files = [
    ".gitignore",
    "README.md",
    "package.json",
    "src/App.tsx",
    "src/main.tsx",
    "src/styles.css",
    "src/api.ts",
    "src/components/Header.tsx",
    "src/components/Footer.tsx",
    "src/components/ContactForm.tsx",
    "src/pages/Accueil.tsx",
    "src/pages/Mentions légales.tsx",
    "public/logo.png",
    "docs/adr/0001-choix-du-framework.md",
    "src-tauri/src/lib.rs",
    "src-tauri/Cargo.toml",
  ];
  return { files: files.sort(), truncated: false };
}

/** Skills fictifs de l'écran Skills : chaque origine, un masqué, un caché du menu `/`. */
function fakeSkillFiles(cwd: string | null): SkillFile[] {
  const e = (name: string, description: string, source: SkillFile["source"], folder: string, more: Partial<SkillFile> = {}): SkillFile => ({
    name, description, source, folder, path: `${folder}\\SKILL.md`, plugin: null, command: false, userInvocable: true, maskedBy: null, ...more,
  });
  const home = "C:\\Users\\demo\\.claude";
  const revue = `${home}\\skills\\revue-css`;
  return [
    e("revue-css", "Vérifier les styles avant une mise en ligne", "user", revue),
    e("contexte-interne", "Règles que Claude lit de lui-même", "user", `${home}\\skills\\contexte-interne`, { userInvocable: false }),
    e("outils:format", "Formater un fichier selon les règles de l'équipe", "user", `${home}\\commands\\outils`, { command: true, path: `${home}\\commands\\outils\\format.md` }),
    ...(cwd
      ? [
          e("deployer", "Déployer le site sur l'hébergement de test", "project", `${cwd}\\.claude\\skills\\deployer`),
          e("revue-css", "Revue des styles propre au projet", "project", `${cwd}\\.claude\\skills\\revue-css`, { maskedBy: `${revue}\\SKILL.md` }),
        ]
      : []),
    e("mon-plugin:tdd", "Développement piloté par les tests : rouge, vert, refactorisation", "plugin", `${home}\\plugins\\cache\\mon-plugin\\skills\\tdd`, { plugin: "mon-plugin" }),
  ];
}

/** Commandes `/…` fictives (menu de la zone de saisie), une de chaque provenance au moins. */
function fakeSlashCommands(): SlashEntry[] {
  const e = (name: string, description: string, source: SlashEntry["source"], argumentHint: string | null = null): SlashEntry => ({
    name,
    description,
    source,
    argumentHint,
  });
  return [
    e("add-dir", "Ajouter un dossier de travail à la session", "builtin", "<chemin>"),
    e("clear", "Nouvelle conversation, contexte vidé", "builtin", "[nom]"),
    e("code-review", "Relire les changements en cours ou une PR", "builtin", "[niveau] [pr|branche|chemin]"),
    e("compact", "Résumer la conversation pour libérer du contexte", "builtin", "[instructions]"),
    e("config", "Ouvrir les réglages", "builtin", "[clé=valeur]"),
    e("context", "Visualiser l'occupation du contexte", "builtin"),
    e("help", "Afficher l'aide et les commandes disponibles", "builtin"),
    e("init", "Créer un guide CLAUDE.md pour le projet", "builtin"),
    e("mcp", "Gérer les serveurs MCP", "builtin"),
    e("model", "Changer de modèle", "builtin", "[modèle]"),
    e("permissions", "Gérer les règles de permission des outils", "builtin"),
    e("resume", "Reprendre une conversation", "builtin", "[session]"),
    e("usage", "Coût de la session et limites d'utilisation", "builtin"),
    e("deployer", "Déployer le site sur l'hébergement de test", "project", "[environnement]"),
    e("revue-css", "Vérifier les styles avant une mise en ligne", "user"),
    e("outils:format", "Formater un fichier selon les règles de l'équipe", "user", "[fichier]"),
    e("mon-plugin:tdd", "Développement piloté par les tests : rouge, vert, refactorisation", "plugin"),
    e("mon-plugin:diagnostic", "Boucle de diagnostic pour les bugs difficiles et les régressions de performance, avec une description assez longue pour être coupée", "plugin"),
  ];
}

function fakePty(cmd: string, a: Record<string, unknown>): unknown {
  const key = String(a.key ?? a.sessionId ?? "");
  switch (cmd) {
    case "pty_resume":
    case "pty_new_session": {
      const cwd = String(a.cwd);
      const exists = scan.projects.some((p) => p.sessions.some((s) => s.id === key));
      const wt = cmd === "pty_new_session" && !exists && typeof a.worktree === "string" ? a.worktree : undefined;
      // Dupliquer : copie de `forkOf` (voir fakeFork).
      const forkOf = cmd === "pty_new_session" && !exists && typeof a.forkOf === "string" ? a.forkOf : undefined;
      const args = forkOf
        ? `--resume ${forkOf} --fork-session --session-id ${key}`
        : cmd === "pty_new_session" && !exists
          ? `${wt === undefined ? "" : `--worktree ${wt ? wt + " " : ""}`}--session-id ${key}`
          : `--resume ${key}`;
      attachChannel(key, a);
      if (forkOf && !fakePtys.has(key)) fakeFork(forkOf, key);
      if (!fakePtys.has(key)) {
        fakePtys.set(key, { cwd, line: "", worktree: wt });
        ptyOut(key, `\x1b[38;5;173m✻ Faux Claude Code\x1b[0m (npm run dev)\r\n  claude ${args}\r\n  dans ${cwd}\r\n\r\n> `);
        // Lancement (« Launch »), puis le hook SessionStart : tout de suite pour une reprise,
        // après une fausse question de confiance (2,5 s) pour une nouvelle conversation.
        setActivity(key, { state: "waiting", kind: "start", event: "Launch" });
        if (!exists && !forkOf) ptyOut(key, "Faire confiance à ce dossier ? (fictif)\r\n> ");
        setTimeout(() => fakePtys.has(key) && setActivity(key, { state: "waiting", kind: "start", event: "SessionStart" }), exists || forkOf ? 300 : 2500);
        if (cmd === "pty_resume" && !a.headless) noteFakeResume(key);
      }
      return { key, cwd, running: true };
    }
    case "pty_write": {
      const t = fakePtys.get(key);
      if (!t) throw "Ce terminal n'est pas ouvert.";
      const data = String(a.data);
      if (fakePermissions.has(key)) {
        fakePermissionKeys(key, data);
        return null;
      }
      if (fakeAsks.has(key)) {
        fakeQuestionKeys(key, data);
        return null;
      }
      if (data === "\x1b[Z") {
        fakeCycleMode(key);
        return null;
      }
      if (data === "\x1b") {
        // Échap (« Arrêter ») : interrompt la réponse en cours.
        clearTimeout(activityTimers.get(key));
        ptyOut(key, "\r\n\x1b[2m(interrompu)\x1b[0m\r\n> ");
        setActivity(key, { state: "waiting", kind: "turn", event: "Interrupt" });
        return null;
      }
      // Collage encadré (ESC[200~ … ESC[201~) : les retours à la ligne font partie du message.
      for (const ch of data.replace(/\x1b\[20[01]~/g, "")) {
        if (ch === "\n") {
          t.line += "\n";
          ptyOut(key, "\r\n  ");
        } else if (ch === "\r") {
          const line = t.line.trim();
          t.line = "";
          if (line === "/exit") {
            fakePtys.delete(key);
            ptyOut(key, "\r\nAu revoir.\r\n");
            ptySend(key, { kind: "exit", code: 0 }, 10);
            setActivity(key, null);
            return null;
          }
          if (line) fakeReply(key, line);
          if (line) fakeFirstMessage(key, t.cwd, line.split("\n")[0], t.worktree);
          ptyOut(key, `\r\n\x1b[2m(réponse fictive à « ${line} »)\x1b[0m\r\n> `);
          // Une commande `/…` locale (menu) ne déclenche aucun hook.
          if (!line.startsWith("/")) fakeTurn(key, line);
        } else if (ch === "\x7f") {
          if (t.line) {
            t.line = t.line.slice(0, -1);
            ptyOut(key, "\b \b");
          }
        } else if (ch >= " ") {
          t.line += ch;
          ptyOut(key, ch);
        }
      }
      return null;
    }
    case "pty_kill":
      fakePtys.delete(key);
      fakePermissions.delete(key);
      fakeAsks.delete(key);
      setActivity(key, null);
      return null;
    case "pty_list":
      return [...fakePtys].map(([k, t]) => ({ key: k, cwd: t.cwd, running: true }));
    default: // pty_resize, pty_quit
      return null;
  }
}

/** Commande d'un bloc ▶ exécutée « dans le terminal intégré » : fausse sortie, puis fin. */
function fakeRun(a: Record<string, unknown>) {
  const key = `run-${a.runId}`;
  attachChannel(key, a);
  const shown = String(a.code).replace(/\n/g, "\r\n$ ");
  ptyOut(key, `\x1b[2m$ ${shown}\x1b[0m\r\n(sortie fictive, dans ${a.cwd})\r\n`);
  ptySend(key, { kind: "exit", code: 0 }, 800);
  return { key, cwd: a.cwd, running: true };
}

/**
 * Console du navigateur : `__devTouchSession()` simule une écriture de Claude Code dans une
 * conversation (la plus récente du premier projet par défaut) puis émet `sessions-changed`.
 */
function devTouchSession(id?: string) {
  const p = id ? scan.projects.find((x) => x.sessions.some((s) => s.id === id)) : scan.projects[0];
  const target = p?.sessions.find((s) => !id || s.id === id);
  if (!p || !target) return;
  const at = new Date();
  const touched = { ...target, updatedAt: at.toISOString(), modifiedMs: at.getTime(), fileSize: target.fileSize + 100, messageCount: target.messageCount + 1 };
  scan = {
    ...scan,
    projects: scan.projects.map((x) =>
      x === p ? { ...x, lastActivity: touched.updatedAt, sessions: [touched, ...x.sessions.filter((s) => s !== target)] } : x,
    ),
  };
  void emit("sessions-changed", null);
}

export function installDevMock() {
  (window as unknown as { __devTouchSession: typeof devTouchSession }).__devTouchSession = devTouchSession;
  mockWindows("main");
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd.startsWith("pty_")) return fakePty(cmd, a);
    // Les hubs changent : suggestions recalculées (règle « hub »), comme lib.rs.
    if (cmd.startsWith("hub_") && cmd !== "hub_messages") emitSuggestions();
    if (cmd === "activity_list") return [...activities.values()];
    if (cmd === "usage_limits") return usageLimits;
    // File de tickets du Chantier : rien d'enregistré entre deux rechargements.
    if (cmd === "chantier_queues_load") return null;
    if (cmd === "chantier_queues_save" || cmd === "keep_awake") return null;
    // Tâches planifiées : gardées d'un rechargement à l'autre, le temps de l'onglet.
    if (cmd === "scheduled_tasks_load") return JSON.parse(sessionStorage.getItem("mock.scheduledTasks") ?? "null");
    if (cmd === "scheduled_tasks_save") return void sessionStorage.setItem("mock.scheduledTasks", JSON.stringify(a.data));
    if (cmd === "scheduled_git_state") return { repo: String(a.path), head: "abc1234", files: {}, untracked: [] };
    if (cmd === "scheduled_git_changes") return [];
    if (cmd === "scheduled_clean_setup") return { exe: "C:\\ClaudeManager\\claude-manager.exe", dataDirs: [], open: [] };
    if (cmd === "scheduled_worktree_create") {
      const path = `${a.path}\\.claude\\worktrees\\${a.name}`;
      return { name: a.name, repo: a.path, path, cwd: path, branch: `worktree-${a.name}`, base: "abc1234def", baseBranch: "main" };
    }
    if (cmd === "scheduled_worktree_commit") return "f00ba42";
    if (cmd === "scheduled_worktree_has_work") return false;
    if (cmd === "scheduled_worktree_remove") return null;
    if (cmd === "scheduled_report") return "Rien à signaler (compte rendu fictif).\n\n- Fait : lecture du projet.";
    // Notifications système : écrites dans la console.
    if (cmd === "notify_system") {
      console.info("[mock] notification système :", a.title, "—", a.body);
      return false;
    }
    if (cmd === "vcs_commit") return "abc1234";
    if (cmd.startsWith("review_")) return fakeReviewCommand(cmd, a);
    if (cmd === "vcs_files") return fakeReviewFiles.map((f) => ({ ...f, read: fakeReviewRead.get(f.path) ?? null }));
    if (cmd === "vcs_pending_changelists") return [{ change: "1234", description: "Panier" }];
    if (cmd === "vcs_detect") return { kind: /p4$/i.test(String(a.path)) ? "p4" : "git", root: String(a.path) };
    if (cmd === "changes_turns") return fakeChangesTurns(String(a.sessionId));
    if (cmd === "changes_files") return fakeChanges(a);
    if (cmd === "changes_reasons") return fakeReasons;
    if (cmd === "changes_set_read") {
      const marks = fakeRead.get(String(a.sessionId)) ?? new Map<string, string | null>();
      fakeRead.set(String(a.sessionId), marks.set(String(a.file), a.fingerprint as string | null));
      return null;
    }
    if (/^changes_(thread|reanchor|add_comment|reply|set_resolved)/.test(cmd)) return fakeChangesThreads(cmd, a);
    if (cmd === "vcs_out_of_changelist") return fakeLoose;
    if (cmd === "changes_add_to_changelist") {
      fakeLoose = fakeLoose.filter((f) => !(a.files as string[]).includes(f.localPath));
      return null;
    }
    if (cmd === "changes_open_external_diff") throw new Error("Outil de diff externe fictif.");
    if (cmd === "vcs_prepare_ticket" || cmd === "vcs_inherit_changelist") return null;
    if (cmd === "usage_report") return fakeUsageReport(a);
    if (cmd === "suggestions_list") return fakeSuggestions();
    if (cmd === "conversation_read") return fakeConversationRead(a);
    if (cmd === "tool_result_read") return fakeToolResultRead(a);
    if (cmd === "subagent_read") return fakeSubagentRead(a);
    if (cmd === "conversation_tool_preview") return fakeToolPreview(a);
    if (cmd === "hub_messages") return fakeHubMessages(String(a.hubId));
    if (cmd === "messaging_directory") return fakeNames;
    // Nom de messagerie actuel : seulement si la conversation « tourne » (terminal fictif ouvert).
    if (cmd === "messaging_name") {
      const id = String(a.sessionId);
      return fakePtys.has(id) ? (fakeNames.find((n) => n.sessionId === id)?.name ?? `fictif-${id.slice(0, 4)}`) : null;
    }
    if (cmd === "list_slash_commands") return fakeSlashCommands();
    if (cmd === "skill_files") return fakeSkillFiles((a.cwd as string | null) ?? null);
    if (cmd === "skill_file_read")
      return `# Étapes\n\nContenu fictif de \`${String(a.path)}\`.\n\n1. Lire les **fichiers modifiés**\n2. Lancer les tests\n\n\`\`\`js\nconst ok = true;\n\`\`\`\n\nVoir la [documentation](https://code.claude.com/docs).\n`;
    if (cmd === "list_reviewer_agents")
      return [
        { name: "securite", description: "Relit les failles et les secrets", model: "opus", location: "personal", path: "~/.claude/agents/securite.md", masked: true, error: null },
        { name: "securite", description: "Sécurité, règles du projet", model: null, location: "project", path: ".claude/agents/securite.md", masked: false, error: null },
        { name: "unreal", description: "Spécialiste Unreal Engine", model: "sonnet", location: "project", path: ".claude/agents/unreal.md", masked: false, error: null },
        { name: "casse", description: "", model: null, location: "project", path: ".claude/agents/casse.md", masked: false, error: "invalidHeader" },
      ];
    if (cmd === "read_reviewer_agent") {
      const name = String(a.path).replace(/^.*[\\/]/, "").replace(/\.md$/, "");
      return { path: String(a.path), fields: { name, description: `Reviewer ${name}`, model: null, prompt: "Tu relis le travail de l'auteur." }, fingerprint: "mock" };
    }
    if (cmd === "save_reviewer_agent") {
      const f = a.fields as { name: string };
      return { path: `${a.location === "personal" ? "~/.claude" : ".claude"}/agents/${f.name}.md`, fingerprint: "mock", vcs: { actions: [{ verb: "add", path: `.claude/agents/${f.name}.md` }], error: null } };
    }
    if (cmd === "delete_reviewer_agent") return { actions: [], error: null };
    if (cmd === "open_reviewer_agent") return null;
    if (cmd === "list_files") return fakeFiles();
    if (cmd === "run_integrated") return fakeRun(a);
    if (cmd === "plugin:opener|open_url") return void window.open(String(a.url), "_blank");
    console.info("[mock]", cmd, a);
    switch (cmd) {
      case "scan":
        // Copie neuve à chaque appel, comme le JSON du vrai backend (mesure du partage d'objets).
        return structuredClone(scan);
      case "config_issue":
      case "crash_log_take":
        return null;
      case "get_config":
        return config;
      case "is_git_repo":
        return fakeGitRepos().includes(String(a.path));
      case "mcp_servers":
        // Serveurs MCP de l'infobulle du poids de départ : seulement pour SiteVitrine.
        return String(a.path) === site.path
          ? [
              { name: "playwright", source: "project" },
              { name: "github", source: "user" },
            ]
          : [];
      case "worktree_offer": {
        // Même règle que worktrees::worktree_offer (≥ 2 conversations hors worktree, dépôt git).
        const norm = (d: string) => d.replace(/[\\/]+/g, "\\").replace(/\\$/, "").toLowerCase();
        const dir = String(a.path);
        const open = a.open as OpenConversation[];
        const n = open.filter((c) => c.running && !c.inWorktree && !/[\\/]\.claude[\\/]worktrees[\\/]/i.test(c.cwd) && norm(c.cwd) === norm(dir)).length;
        return n >= 2 && fakeGitRepos().includes(dir) ? n : null;
      }
      case "save_config":
        config = { ...(a.cfg as Config), archives: config.archives, handoffLinks: config.handoffLinks, hubs: config.hubs };
        emitSuggestions();
        return config;
      case "search_sessions":
        return [];
      case "check_open_elsewhere": {
        // Même règle que actions::may_be_open_elsewhere (2 minutes, sauf écriture de l'app).
        const s = scan.projects.flatMap((p) => p.sessions).find((x) => x.id === a.sessionId && x.projectKey === a.projectKey);
        const released = a.releasedAt as number | null;
        if (s && Date.now() - s.modifiedMs < 120_000 && !(released && s.modifiedMs <= released + 5000))
          throw activeError("elsewhere");
        return null;
      }
      case "search_all":
        return mockSearchAll(String(a.query ?? ""));
      case "draft_read": {
        const d = fakeDrafts.get(String(a.sessionId));
        return d ? { ...d, missing: [] } : null;
      }
      case "draft_write":
        fakeDrafts.set(String(a.sessionId), a.draft as Draft);
        return null;
      case "trash_session": {
        const p = scan.projects.find((x) => x.sessions.some((s) => s.id === a.sessionId))!;
        const s = p.sessions.find((x) => x.id === a.sessionId)!;
        if (!a.force && Date.now() - s.modifiedMs < 120_000)
          throw activeError("here");
        p.sessions = p.sessions.filter((x) => x !== s);
        scan = { ...scan };
        dropFromHubs(s.id);
        return null;
      }
      case "archive_session": {
        // Une conversation de worktree a une clé de stockage différente de son projet : recherche par id.
        const p = scan.projects.find((x) => x.sessions.some((s) => s.id === a.sessionId))!;
        const s = p.sessions.find((x) => x.id === a.sessionId)!;
        if (!a.force && Date.now() - s.modifiedMs < 120_000)
          throw activeError("here");
        p.sessions = p.sessions.filter((x) => x !== s);
        archived.set(s.id, s);
        scan = { ...scan };
        config = {
          ...config,
          archives: [...config.archives, { sessionId: s.id, projectKey: p.key, projectPath: p.path, title: s.title, messageCount: s.messageCount, updatedAt: s.updatedAt, archivedAt: Date.now(), originalFile: "", originalDir: null, archivedFile: "", archivedDir: null }],
        };
        return config;
      }
      case "restore_archive": {
        // Remet la conversation dans son projet : elle retrouve sa section et sa couleur.
        const s = archived.get(String(a.sessionId));
        const p = s && scan.projects.find((x) => x.key === s.projectKey);
        if (s && p) {
          p.sessions = [...p.sessions, s].sort((x, y) => (y.updatedAt ?? "").localeCompare(x.updatedAt ?? ""));
          archived.delete(s.id);
          scan = { ...scan };
        }
        config = { ...config, archives: config.archives.filter((x) => x.sessionId !== a.sessionId) };
        return config;
      }
      // Propositions de skills (voir skills.rs) : une au seuil, une en dessous.
      case "skills_analysis_prompt":
        return "[Analyse de fin de conversation] (question fictive)";
      case "skills_record":
        return true;
      case "skills_list":
        return {
          due: !skillsReviewed,
          threshold: 3,
          proposals: [
            {
              id: "p1",
              name: "notes-de-version",
              description: "Rédige les notes de version depuis le dernier tag, au format du projet.",
              status: "pending",
              createdAt: now - 5 * 86_400_000,
              count: 3,
              projectScope: "C:\\Users\\moi\\Projets\\ClaudeManager",
              latestProject: "C:\\Users\\moi\\Projets\\ClaudeManager",
              occurrences: [5, 3, 1].map((d, i) => ({ at: now - d * 86_400_000, project: "C:\\Users\\moi\\Projets\\ClaudeManager", sessionId: `s${i}`, summary: `Préparer les notes de la version 0.${10 + i}` })),
            },
            {
              id: "p2",
              name: "revue-perf",
              description: "Passe en revue les performances d'une page.",
              status: "pending",
              createdAt: now - 2 * 86_400_000,
              count: 1,
              projectScope: null,
              latestProject: "C:\\Users\\moi\\Projets\\Site",
              occurrences: [{ at: now - 2 * 86_400_000, project: "C:\\Users\\moi\\Projets\\Site", sessionId: "s9", summary: "Pourquoi la page d'accueil est lente" }],
            },
          ].filter((p) => !skillsDone.has(p.id)),
        };
      case "skills_mark_reviewed":
        skillsReviewed = true;
        return null;
      case "skills_set_status":
        skillsDone.add(String(a.id));
        return null;
      case "skills_creation_message":
        return `/skill-creator Crée le skill ${a.id} (message fictif)`;
      case "handoff_summary": {
        // Même règle que handoff::last_reply : textes de l'agent après le dernier message de
        // l'utilisateur (et après sa dernière action).
        const t = fakeTranscript(String(a.sessionId)) ?? [];
        const after = t.slice(t.map((e) => e.kind).lastIndexOf("user") + 1);
        const summary = after
          .slice(after.map((e) => e.kind).lastIndexOf("tool") + 1)
          .flatMap((e) => (e.kind === "assistant" ? [e.text] : []))
          .join("\n\n")
          .trim();
        if (!summary) return null;
        const firstMessage = `Cette conversation prend la suite de « ${a.parentTitle} », dont le contexte était trop rempli. Voici le résumé de passation qu'elle a rédigé pour toi :\n\n<handoff-summary>\n${summary}\n</handoff-summary>`;
        return { summary, firstMessage };
      }
      case "handoff_finish": {
        // Même règle que lib.rs : la parente est archivée, la suite prend sa section, sa
        // couleur et le lien parente → suite.
        const parent = String(a.parentId);
        const successor = String(a.successorId);
        const p = scan.projects.find((x) => x.sessions.some((s) => s.id === parent));
        const s = p?.sessions.find((x) => x.id === parent);
        if (p && s) {
          p.sessions = p.sessions.filter((x) => x !== s);
          archived.set(s.id, s);
          scan = { ...scan };
          const entry = { sessionId: s.id, projectKey: p.key, projectPath: p.path, title: s.title, messageCount: s.messageCount, updatedAt: s.updatedAt, archivedAt: Date.now(), originalFile: "", originalDir: null, archivedFile: "", archivedDir: null };
          config = { ...config, archives: [...config.archives, entry] };
        }
        const projects = Object.fromEntries(
          Object.entries(config.projects).map(([k, prefs]) => [
            k,
            {
              ...prefs,
              sections: (prefs.sections ?? []).map((sec) => {
                const ids = sec.conversationIds.filter((id) => id !== successor);
                const i = ids.indexOf(parent);
                return { ...sec, conversationIds: i < 0 ? ids : [...ids.slice(0, i + 1), successor, ...ids.slice(i + 1)] };
              }),
            },
          ]),
        );
        const color = config.conversations[parent]?.color;
        config = {
          ...config,
          projects,
          conversations: color ? { ...config.conversations, [successor]: { ...config.conversations[successor], color } } : config.conversations,
          handoffLinks: { ...config.handoffLinks, [parent]: { successorId: successor, at: Date.now() } },
          // La suite prend la place et le rôle de la parente dans son hub.
          hubs: config.hubs.map((h) =>
            h.members.some((m) => m.conversationId === parent)
              ? { ...h, members: h.members.filter((m) => m.conversationId !== successor).map((m) => (m.conversationId === parent ? { ...m, conversationId: successor } : m)) }
              : h,
          ),
        };
        emitSuggestions();
        setTimeout(() => emit("sessions-changed", null), 300);
        return { config, archiveError: null };
      }
      case "archive_purge_report":
        return null;
      case "trash_archive":
        config = { ...config, archives: config.archives.filter((x) => x.sessionId !== a.sessionId) };
        dropFromHubs(String(a.sessionId));
        return config;
      case "hub_create": {
        const name = String(a.name ?? "").trim();
        if (!name) throw "Le nom du hub est vide.";
        const hub: Hub = { id: `hub-${Date.now().toString(16)}`, name, color: (a.color as string | null) ?? null, members: [], createdAt: Date.now(), archived: null };
        config = { ...config, hubs: [...config.hubs, hub] };
        return { config, hubId: hub.id };
      }
      case "hub_update":
        return changeHub(String(a.hubId), (h) => ({ ...h, name: String(a.name).trim() || h.name, color: (a.color as string | null) ?? null }));
      case "hub_delete":
        changeHub(String(a.hubId), (h) => h);
        config = { ...config, hubs: config.hubs.filter((h) => h.id !== a.hubId) };
        return config;
      case "hub_set_member":
        return setHubMember(String(a.hubId), String(a.conversationId), a.role as HubRole);
      case "hub_remove_member":
        return changeHub(String(a.hubId), (h) => ({ ...h, members: h.members.filter((m) => m.conversationId !== a.conversationId) }));
      case "hub_mark_archived":
        return changeHub(String(a.hubId), (h) => ({ ...h, archived: { archivedAt: Date.now(), sessionIds: a.sessionIds as string[] } }));
      case "hub_restore": {
        // Même règle que lib.rs : les conversations archivées avec le hub reviennent, puis le hub.
        const hub = config.hubs.find((h) => h.id === a.hubId);
        const ids = hub?.archived?.sessionIds ?? [];
        let restored = 0;
        for (const id of ids) {
          const s = archived.get(id);
          // Projet affiché au moment de l'archivage (une conversation de worktree a une autre clé de stockage).
          const key = config.archives.find((x) => x.sessionId === id)?.projectKey;
          const p = s && scan.projects.find((x) => x.key === key);
          if (s && p) {
            p.sessions = [...p.sessions, s].sort((x, y) => (y.updatedAt ?? "").localeCompare(x.updatedAt ?? ""));
            archived.delete(id);
            restored++;
          }
        }
        scan = { ...scan };
        config = { ...config, archives: config.archives.filter((x) => !ids.includes(x.sessionId)) };
        changeHub(String(a.hubId), (h) => ({ ...h, archived: null }));
        return { config, restored, errors: [] };
      }
      case "mark_project_archived":
        config = {
          ...config,
          projects: { ...config.projects, [String(a.projectKey)]: { ...config.projects[String(a.projectKey)], archived: { archivedAt: Date.now(), sessionIds: a.sessionIds as string[] } } },
        };
        return config;
      case "restore_project": {
        // Même règle que lib.rs : les conversations archivées avec le projet reviennent, puis le
        // projet, et le hub archivé d'une conversation restaurée revient avec elle.
        const key = String(a.projectKey);
        const ids = config.projects[key]?.archived?.sessionIds ?? [];
        const back: string[] = [];
        for (const id of ids) {
          const s = archived.get(id);
          const p = s && scan.projects.find((x) => x.key === key);
          if (s && p) {
            p.sessions = [...p.sessions, s].sort((x, y) => (y.updatedAt ?? "").localeCompare(x.updatedAt ?? ""));
            archived.delete(id);
            back.push(id);
          }
        }
        const restored = back.length;
        scan = { ...scan };
        config = {
          ...config,
          hubs: config.hubs.map((h) => (h.archived?.sessionIds.some((id) => back.includes(id)) ? { ...h, archived: null } : h)),
          archives: config.archives.filter((x) => !ids.includes(x.sessionId)),
          projects: { ...config.projects, [key]: { ...config.projects[key], archived: null } },
        };
        return { config, restored, errors: [] };
      }
      case "plugin:dialog|ask":
        return window.confirm(String(a.message));
      case "plugin:dialog|save": {
        // Export Markdown : chemin fictif, rien n'est écrit (voir `conversation_export`).
        const name = (a.options as { defaultPath?: string } | undefined)?.defaultPath ?? "conversation.md";
        return "C:\\Exports\\" + name;
      }
      case "conversation_export":
        return null; // fichier « écrit » (rien sur le disque en mode démo)
      case "plugin:dialog|message": {
        // `ask` avec des libellés personnalisés passe par ici : renvoie le libellé choisi.
        const custom = (a.buttons as { OkCancelCustom?: [string, string] } | undefined)?.OkCancelCustom;
        if (custom) return window.confirm(String(a.message)) ? custom[0] : custom[1];
        window.alert(String(a.message));
        return null;
      }
      case "plugin:app|version":
        return "0.1.0";
      case "plugin:updater|check":
        return null; // « Vous utilisez la dernière version »
      case "turn_checks_list":
        return [...fakeChecks.values()];
      case "turn_checks_cancel":
        stopFakeChecks(String(a.sessionId));
        return null;
      case "turn_checks_dismiss":
        setFakeChecks(String(a.sessionId), null);
        return null;
      case "checks_suspensions":
        return (a.items as ProjectCheck[]).map((c) => (c.command.includes("introuvable") ? { kind: "gone", scripts: {} } : c.command === "npm test" && !c.scripts ? { kind: "changed", scripts: { test: "vitest run" } } : null));
      case "checks_retain":
        return a.command === "npm test" ? { test: "vitest run" } : {};
      case "checks_answered":
        fakeDrifts.delete(String(a.sessionId));
        emitSuggestions();
        return null;
      case "checks_search_prompt":
        return "Cherche les commandes qui vérifient ce projet, et termine par un bloc <project-checks>. (consigne fictive)";
      case "checks_search_result": {
        const project = scan.projects.find((p) => p.path === a.project);
        const answer = fakeTranscript(String(a.sessionId))?.some((e) => e.kind === "assistant" && e.text.includes("<project-checks>"));
        if (!project || !answer) return null;
        const after = { command: "make check", dir: "", patterns: ["*.js"], validated: false };
        if (config.projects[project.key]?.checks?.items.some((c) => c.command === after.command)) return 0;
        fakeDrifts.set(String(a.sessionId), { project, drifts: [{ kind: "new", key: "new-make", before: null, after }], asked: true });
        emitSuggestions();
        return 1;
      }
      default:
        return null;
    }
  }, { shouldMockEvents: true }); // `listen`/`emit` simulés : le faux terminal émet ses évènements.
  startDemoActivity();
  // Fenêtre des Changements seule : pas de fenêtre principale pour envoyer les commentaires.
  if (new URLSearchParams(window.location.search).has("changes")) void import("./changeThreads").then((m) => m.startThreadSender());
}

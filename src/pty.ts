// Terminal intégré : appels au backend (src-tauri/src/pty.rs) et distribution de la sortie
// à chaque terminal.
//
// La sortie d'un terminal arrive par un `Channel` Tauri (pas un évènement diffusé à toutes
// les fenêtres), donné à chaque lancement ou rattachement (`outputChannel`) : un canal neuf à
// chaque fois, car le backend numérote les messages de chaque canal à partir de 0. Tous les
// canaux d'une clé alimentent la même distribution : terminal affiché (`subscribePty`) et
// observateurs (`watchPtyOutput`). La fin de `claude` arrive par le même canal, après la
// dernière sortie ; celle d'un canal remplacé est ignorée (ancien `claude`, déjà relancé).
//
// Un terminal est repéré par une clé : l'identifiant de la conversation.
// - ptyApi.resume(...)        lance `claude --resume <id>` (ou retrouve le terminal ouvert)
// - ptyApi.newSession(...)    lance `claude --session-id <id>` (nouvelle conversation)
// - prepareNewSession(id, o)  options de lancement d'une nouvelle conversation (worktree, copie, nom, droits)
// - forgetNewSession(id)      oublie ces options, sauf les droits (fichier apparu, conversation abandonnée)
// - ptyApi.write(key, texte)  envoie du texte au terminal (frappes, message à envoyer)
// - isTerminalRunning(key)    vrai si `claude` tourne dans le terminal de la conversation
// - syncTerminals()           au chargement : terminaux déjà ouverts (page rechargée)
// - subscribePty(key, ...)    reçoit la sortie et la fin de `claude` pour cette clé
// - watchPtyOutput(key, fn)   observe aussi la sortie (pied de conversation : mode affiché)

import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { t } from "./i18n";

export interface PtyInfo {
  key: string;
  cwd: string;
  running: boolean;
}

/** Message du canal de sortie d'un terminal (`PtyMessage` dans pty.rs). */
export type PtyMessage = { kind: "data"; data: string } | { kind: "exit"; code: number | null };

export const ptyApi = {
  /** `headless` : lancé sans terminal affiché (l'app répond elle-même à la console). */
  resume: (sessionId: string, cwd: string, cols: number, rows: number, headless = false) =>
    launch("pty_resume", sessionId, { cwd, cols, rows, headless }),
  /**
   * `claude --session-id <id>` (ou `--resume` si le fichier existe déjà). `worktree` : nom du
   * nouveau worktree (`claude --worktree [nom] --session-id <id>`, vide = nom choisi par Claude Code).
   * `forkOf` : conversation dupliquée (`claude --resume <forkOf> --fork-session --session-id <id>`).
   */
  newSession: (sessionId: string, cwd: string, cols: number, rows: number, worktree?: string, reviewOf?: string, forkOf?: string, name?: string, rights?: SessionRights) =>
    launch("pty_new_session", sessionId, {
      cwd,
      cols,
      rows,
      worktree: worktree ?? null,
      reviewOf: reviewOf ?? null,
      forkOf: forkOf ?? null,
      name: name ?? null,
      permissionMode: rights?.permissionMode ?? null,
      disallowedTools: rights?.disallowedTools ?? null,
      addDirs: rights?.addDirs ?? null,
    }),
  write: (key: string, data: string) => invoke<void>("pty_write", { key, data }),
  resize: (key: string, cols: number, rows: number) => invoke<void>("pty_resize", { key, cols, rows }),
  kill: (key: string) => invoke<void>("pty_kill", { key }),
  list: () => invoke<PtyInfo[]>("pty_list"),
  /** Arrête tous les terminaux et ferme l'app (après confirmation de l'utilisateur). */
  quit: () => invoke<void>("pty_quit"),
};

interface PtyHandlers {
  onData: (data: string) => void;
  onExit: (code: number | null) => void;
}

const handlers = new Map<string, PtyHandlers>();
/**
 * Clés dont `claude` tourne, dans toutes les fenêtres : terminaux ouverts au chargement de la
 * page (`syncTerminals`), puis lancements et fermetures diffusés par le backend (`pty-started`,
 * `pty-exited`), et ceux de cette fenêtre dès qu'ils sont connus.
 */
const running = new Set<string>();

/** Au chargement de la page : terminaux déjà ouverts, et suivi des lancements et fermetures. */
export async function syncTerminals(): Promise<void> {
  await listen<string>("pty-started", (e) => running.add(e.payload));
  await listen<string>("pty-exited", (e) => running.delete(e.payload));
  for (const p of await ptyApi.list()) if (p.running) running.add(p.key);
}

/** Dernier canal donné pour chaque clé, jusqu'à la fin de `claude`. */
const channels = new Map<string, Channel<PtyMessage>>();

/** Répartit un message du terminal `key` : terminal affiché, puis observateurs. */
function dispatch(key: string, channel: Channel<PtyMessage>, m: PtyMessage) {
  if (m.kind === "data") {
    handlers.get(key)?.onData(m.data);
    outputWatchers.get(key)?.forEach((w) => w(m.data));
  } else if (channels.get(key) === channel) {
    channels.delete(key);
    running.delete(key);
    handlers.get(key)?.onExit(m.code);
  }
}

/** Canal neuf pour la sortie du terminal `key`, à donner au backend (lancement, rattachement). */
export function outputChannel(key: string): Channel<PtyMessage> {
  const channel: Channel<PtyMessage> = new Channel<PtyMessage>((m) => dispatch(key, channel, m));
  channels.set(key, channel);
  return channel;
}

/** Lance le terminal d'une conversation, ou s'y rattache, avec un canal neuf. */
async function launch(command: string, sessionId: string, args: Record<string, unknown>): Promise<PtyInfo> {
  const previous = channels.get(sessionId);
  const onOutput = outputChannel(sessionId);
  try {
    return await invoke<PtyInfo>(command, { sessionId, ...args, onOutput });
  } catch (e) {
    // Refusé : un terminal déjà ouvert garde son canal, sa fin doit encore compter.
    if (previous && channels.get(sessionId) === onOutput) channels.set(sessionId, previous);
    throw e;
  }
}

/** Observateurs supplémentaires de la sortie (lecture seule, en plus du terminal affiché). */
const outputWatchers = new Map<string, Set<(data: string) => void>>();

/** Observe la sortie d'un terminal sans la consommer. Renvoie la fonction de désabonnement. */
export function watchPtyOutput(key: string, fn: (data: string) => void): () => void {
  let set = outputWatchers.get(key);
  if (!set) outputWatchers.set(key, (set = new Set()));
  set.add(fn);
  return () => {
    set.delete(fn);
    if (set.size === 0 && outputWatchers.get(key) === set) outputWatchers.delete(key);
  };
}

/** Reçoit la sortie d'un terminal. Renvoie la fonction de désabonnement. */
export async function subscribePty(key: string, h: PtyHandlers): Promise<() => void> {
  handlers.set(key, h);
  return () => {
    if (handlers.get(key) === h) handlers.delete(key);
  };
}

/** Lance (ou retrouve) le terminal d'une conversation à reprendre. */
export async function resumeInTerminal(sessionId: string, cwd: string, cols: number, rows: number, headless = false): Promise<PtyInfo> {
  const info = await ptyApi.resume(sessionId, cwd, cols, rows, headless);
  running.add(info.key);
  return info;
}

/** Droits d'une conversation lancée par une tâche planifiée (voir `rights_args` et `add_dir_args` dans pty.rs). */
export interface SessionRights {
  /** `claude --permission-mode`. */
  permissionMode?: string;
  /** `claude --disallowed-tools`. */
  disallowedTools?: string[];
  /** `claude --add-dir` : dossiers accessibles en plus de celui de la conversation. */
  addDirs?: string[];
}

/**
 * Options de lancement d'une nouvelle conversation créée par l'app. `worktree` : nom du nouveau
 * worktree (`claude --worktree [nom]`, vide = nom choisi par Claude Code) ; `forkOf` :
 * conversation dupliquée (`--fork-session`) ; `name` : `claude --name`. Lues à chaque lancement
 * du terminal (une relance avant le premier message les réutilise) ; le backend les ignore dès
 * que le fichier existe, sauf les droits, à redonner à chaque relance.
 */
export interface NewSessionOptions extends SessionRights {
  worktree?: string;
  forkOf?: string;
  name?: string;
}

const newSessions = new Map<string, NewSessionOptions>();

export function prepareNewSession(sessionId: string, opts: NewSessionOptions) {
  if (opts.worktree !== undefined || opts.forkOf || opts.name || opts.permissionMode || opts.disallowedTools || opts.addDirs) newSessions.set(sessionId, opts);
}

/** « Relancer » dans l'onglet garde les droits : Claude Code ne les retient pas d'un lancement à l'autre. */
export function forgetNewSession(sessionId: string) {
  const { permissionMode, disallowedTools, addDirs } = newSessions.get(sessionId) ?? {};
  newSessions.delete(sessionId);
  prepareNewSession(sessionId, { permissionMode, disallowedTools, addDirs });
}

/** Caractères admis dans un nom de worktree (même règle que `validate_worktree_name` côté Rust). */
export function worktreeNameError(name: string): string | null {
  const n = name.trim();
  if (!n) return null; // facultatif
  if (n.length > 64) return t("conversation.worktree.tooLong");
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(n)) return t("conversation.worktree.invalidChars");
  if (n.includes("..") || n.endsWith(".") || n.toLowerCase().endsWith(".lock")) return t("conversation.worktree.invalidEnd");
  return null;
}

/** Lance une nouvelle conversation dont l'app a choisi l'identifiant (ou la reprend si elle a déjà un fichier). */
export async function newSessionInTerminal(sessionId: string, cwd: string, cols: number, rows: number): Promise<PtyInfo> {
  const o = newSessions.get(sessionId);
  const info = await ptyApi.newSession(sessionId, cwd, cols, rows, o?.worktree, undefined, o?.forkOf, o?.name, o);
  running.add(info.key);
  return info;
}

/**
 * Lance la conversation reviewer d'une review (module Review), sans l'afficher : lecture seule,
 * modèle choisi dans les réglages (voir `reviewer_args` dans src-tauri/src/review/mod.rs).
 * `name` : titre de la conversation à sa création (reviewer spécialisé : « Review (nom) »).
 * L'ouvrir ensuite dans un onglet retrouve ce terminal.
 */
export async function startReviewerTerminal(sessionId: string, cwd: string, authorId: string, name?: string): Promise<PtyInfo> {
  const info = await ptyApi.newSession(sessionId, cwd, 120, 40, undefined, authorId, undefined, name);
  running.add(info.key);
  return info;
}

export function isTerminalRunning(key: string): boolean {
  return running.has(key);
}

export function writeToTerminal(key: string, text: string): Promise<void> {
  return ptyApi.write(key, text);
}

export async function killTerminal(key: string): Promise<void> {
  running.delete(key);
  await ptyApi.kill(key);
}

// Terminal intégré : appels au backend (src-tauri/src/pty.rs) et distribution de la sortie
// à chaque terminal.
//
// La sortie d'un terminal arrive par un `Channel` Tauri (pas un évènement diffusé à toutes
// les fenêtres), donné à chaque lancement ou rattachement (`outputChannel`) : un canal neuf à
// chaque fois, car le backend numérote les messages de chaque canal à partir de 0. Tous les
// canaux d'une clé alimentent la même distribution : terminal affiché (`subscribePty`) et
// observateurs (`watchPtyOutput`). La fin de `claude` arrive par le même canal, après la
// dernière sortie.
//
// Un terminal est repéré par une clé : l'identifiant de la conversation.
// - ptyApi.resume(...)        lance `claude --resume <id>` (ou retrouve le terminal ouvert)
// - ptyApi.newSession(...)    lance `claude --session-id <id>` (nouvelle conversation)
// - startInNewWorktree(id, n) la nouvelle conversation démarrera avec `claude --worktree [n]`
// - startAsFork(id, source)   la nouvelle conversation sera une copie de `source` (`--fork-session`)
// - startWithName(id, name)   la nouvelle conversation démarrera avec `claude --name <name>`
// - ptyApi.write(key, texte)  envoie du texte au terminal (frappes, message à envoyer)
// - isTerminalRunning(key)    vrai si `claude` tourne dans le terminal de la conversation
// - subscribePty(key, ...)    reçoit la sortie et la fin de `claude` pour cette clé
// - watchPtyOutput(key, fn)   observe aussi la sortie (pied de conversation : mode affiché)

import { Channel, invoke } from "@tauri-apps/api/core";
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
    invoke<PtyInfo>("pty_resume", { sessionId, cwd, cols, rows, headless, onOutput: outputChannel(sessionId) }),
  /**
   * `claude --session-id <id>` (ou `--resume` si le fichier existe déjà). `worktree` : nom du
   * nouveau worktree (`claude --worktree [nom] --session-id <id>`, vide = nom choisi par Claude Code).
   * `forkOf` : conversation dupliquée (`claude --resume <forkOf> --fork-session --session-id <id>`).
   */
  newSession: (sessionId: string, cwd: string, cols: number, rows: number, worktree?: string, reviewOf?: string, forkOf?: string, name?: string) =>
    invoke<PtyInfo>("pty_new_session", {
      sessionId,
      cwd,
      cols,
      rows,
      worktree: worktree ?? null,
      reviewOf: reviewOf ?? null,
      forkOf: forkOf ?? null,
      name: name ?? null,
      onOutput: outputChannel(sessionId),
    }),
  write: (key: string, data: string) => invoke<void>("pty_write", { key, data }),
  resize: (key: string, cols: number, rows: number) => invoke<void>("pty_resize", { key, cols, rows }),
  kill: (key: string) => invoke<void>("pty_kill", { key }),
  list: () => invoke<PtyInfo[]>("pty_list"),
  /** Arrête tous les terminaux et ferme l'app (après confirmation de l'utilisateur). */
  quit: () => invoke<void>("pty_quit"),
};

export interface PtyHandlers {
  onData: (data: string) => void;
  onExit: (code: number | null) => void;
}

const handlers = new Map<string, PtyHandlers>();
/** Clés dont `claude` tourne, d'après les lancements et les messages reçus. */
const running = new Set<string>();

/** Répartit un message du terminal `key` : terminal affiché, puis observateurs. */
function dispatch(key: string, m: PtyMessage) {
  if (m.kind === "data") {
    handlers.get(key)?.onData(m.data);
    outputWatchers.get(key)?.forEach((w) => w(m.data));
  } else {
    running.delete(key);
    handlers.get(key)?.onExit(m.code);
  }
}

/** Canal neuf pour la sortie du terminal `key`, à donner au backend (lancement, rattachement). */
export function outputChannel(key: string): Channel<PtyMessage> {
  return new Channel<PtyMessage>((m) => dispatch(key, m));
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

/**
 * Nouvelles conversations à démarrer dans un nouveau worktree : identifiant → nom du worktree
 * (vide = nom choisi par Claude Code). Renseigné à la création de la conversation, lu au
 * lancement du terminal ; gardé pour une relance avant le premier message.
 */
const newWorktrees = new Map<string, string>();

/** La prochaine ouverture de cette nouvelle conversation se fera dans un nouveau worktree. */
export function startInNewWorktree(sessionId: string, name: string) {
  newWorktrees.set(sessionId, name);
}

/**
 * Copies de conversations à démarrer (« Dupliquer ») : identifiant de la copie → conversation
 * d'origine. Renseigné à la création, lu au lancement du terminal ; gardé pour une relance
 * avant que la copie ait son fichier (le backend passe alors à `--resume`).
 */
const forkSources = new Map<string, string>();

/** La prochaine ouverture de cette nouvelle conversation fera une copie de `sourceId`. */
export function startAsFork(sessionId: string, sourceId: string) {
  forkSources.set(sessionId, sourceId);
}

/**
 * Nouvelles conversations nommées par l'app (`claude --name`, par exemple un ticket du
 * Chantier) : identifiant → nom. Lu au lancement du terminal ; le backend ne le passe qu'avant
 * le premier message.
 */
const newNames = new Map<string, string>();

/** La prochaine ouverture de cette nouvelle conversation lui donnera ce nom. */
export function startWithName(sessionId: string, name: string) {
  newNames.set(sessionId, name);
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
  const info = await ptyApi.newSession(sessionId, cwd, cols, rows, newWorktrees.get(sessionId), undefined, forkSources.get(sessionId), newNames.get(sessionId));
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

export function anyTerminalRunning(): boolean {
  return running.size > 0;
}

/** Envoie du texte au terminal d'une conversation. */
export function writeToTerminal(key: string, text: string): Promise<void> {
  return ptyApi.write(key, text);
}

/** Arrête `claude` dans ce terminal. */
export async function killTerminal(key: string): Promise<void> {
  running.delete(key);
  await ptyApi.kill(key);
}

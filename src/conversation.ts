// Interface de conversation (ticket 05) : lecture du `.jsonl` affiché en direct et envoi
// des messages au terminal intégré.
//
// - useConversation(id, cwd)   éléments de la conversation, relus en direct (seule la fin
//                              du fichier est relue à chaque changement, voir conversation.rs)
// - sendMessage(key, texte)    envoie un message au terminal (collage encadré puis Entrée)
// - sendInterrupt(key)         Échap : interrompt l'agent, comme dans Claude Code
// - useToolResultText(result)  texte complet d'un résultat d'outil, demandé au dépliage
//                              (la lecture n'en envoie que l'aperçu, voir conversation.rs)
// - useSubagent(toolUseId)     fil d'un sous-agent, lu au dépliage de son action et relu
//                              tant qu'il tourne (voir subagents.rs)

import { createContext, useContext, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { ptyApi } from "./pty";
import { getActivity, subscribeActivity } from "./activity";

export interface DiffLine {
  /** " " inchangée, "-" retirée, "+" ajoutée, "~" séparation entre deux modifications. */
  op: " " | "-" | "+" | "~";
  text: string;
}

/** Tâche d'une liste `TodoWrite` (voir `conversation::Todo` côté Rust). */
export interface Todo {
  content: string;
  /** `pending`, `in_progress` ou `completed` (autre valeur : comme `pending`). */
  status: string;
  /** Forme « en cours » du texte (« Lancement des tests »), si Claude Code la donne. */
  activeForm: string | null;
}

/** Élément affiché de la conversation (voir `conversation::Entry` côté Rust). */
export type ConversationEntry =
  | { kind: "user"; line: number; uuid: string | null; text: string; command: boolean }
  | { kind: "assistant"; line: number; uuid: string | null; text: string }
  /** Raisonnement de Claude (bloc `thinking` dont le texte est écrit). */
  | { kind: "thinking"; line: number; uuid: string | null; text: string; truncated: boolean }
  | {
      kind: "tool";
      line: number;
      uuid: string | null;
      id: string;
      name: string;
      title: string;
      detail: string | null;
      path: string | null;
      diff: DiffLine[] | null;
      diffTruncated: boolean;
      /** Liste complète d'un appel `TodoWrite` (absente pour les autres outils). */
      todos?: Todo[];
    }
  | {
      kind: "toolResult";
      line: number;
      toolUseId: string;
      /** Texte, ou seulement son aperçu si `partial` (voir useToolResultText). */
      text: string;
      isError: boolean;
      /** Le texte complet a été tronqué côté Rust (20 000 caractères). */
      truncated: boolean;
      /** Longueur du texte complet, en caractères. */
      size: number;
      /** Position de la ligne dans le `.jsonl` (relecture du texte complet). */
      offset: number;
      /** `text` n'est que l'aperçu (300 caractères). */
      partial: boolean;
    }
  | { kind: "notice"; line: number; uuid: string | null; text: string; /** Notice de l'app, affichée dans la langue de l'interface. */ code?: "compacted" | "interrupted" }
  | {
      /** Message entre conversations (voir src/messages.ts) : envoyé (`SendMessage`) ou reçu. */
      kind: "message";
      line: number;
      uuid: string | null;
      /** Identifiant de l'appel `SendMessage` (envoi), repris par son résultat. */
      id: string | null;
      sent: boolean;
      /** Destinataire (envoi) ou expéditeur (réception) : nom de messagerie ou `local_<uuid>`. */
      peer: string;
      /** Nom affiché de l'expéditeur (réception). */
      peerName: string | null;
      summary: string | null;
      text: string;
      truncated: boolean;
      timestamp: string | null;
    };

/** Consommation de jetons d'une réponse de l'agent (`message.usage`). */
export interface Usage {
  inputTokens: number;
  cacheCreationInputTokens: number;
  cacheReadInputTokens: number;
  outputTokens: number;
}

/** Modèle, mode et consommation relevés dans une partie lue (voir `conversation::Meta`). */
export interface ChunkMeta {
  model: string | null;
  modelIdentity: { id: string; name: string | null } | null;
  modelLine: number | null;
  modelSwitch: { name: string; line: number } | null;
  permissionMode: string | null;
  permissionModeLine: number | null;
  usage: Usage | null;
  /** Horodatage de la dernière réponse (ms), hors sous-agent. */
  usageAt: number | null;
  /** Durée de vie du cache (ms), si la partie lue a écrit en cache. */
  cacheTtlMs: number | null;
  outputs: { id: string; tokens: number }[];
}

interface Chunk {
  exists: boolean;
  reset: boolean;
  headSkipped: boolean;
  entries: ConversationEntry[];
  offset: number;
  line: number;
  meta?: ChunkMeta;
}

/** Informations du pied de conversation : dernières valeurs connues. */
export interface ConversationMeta {
  /** Modèle de la dernière réponse (`claude-opus-5-5`). */
  model: string | null;
  /** Dernier modèle annoncé par Claude Code (identifiant avec `[1m]`, nom lisible). */
  modelIdentity: { id: string; name: string | null } | null;
  /** Ligne de la dernière réponse ou annonce de modèle. */
  modelLine: number | null;
  /** Dernier changement par `/model` (nom lisible), plus récent que `modelLine` s'il y a lieu. */
  modelSwitch: { name: string; line: number } | null;
  /** Dernier mode de permission enregistré, et la ligne où il l'a été. */
  permissionMode: string | null;
  permissionModeLine: number | null;
  /** Consommation de la dernière réponse (contexte utilisé). */
  usage: Usage | null;
  /** Heure de la dernière réponse principale, hors sous-agent (ms depuis 1970), si lisible. */
  usageAt: number | null;
  /** Durée de vie du cache de prompt (ms) relevée dans `usage.cache_creation` ; null tant
   *  qu'aucune écriture n'a été lue (5 minutes supposées, voir src/cacheWarning.ts). */
  cacheTtlMs: number | null;
  /** Somme des jetons produits par les réponses lues. */
  outputTotal: number;
}

const EMPTY_META: ConversationMeta = { model: null, modelIdentity: null, modelLine: null, modelSwitch: null, permissionMode: null, permissionModeLine: null, usage: null, usageAt: null, cacheTtlMs: null, outputTotal: 0 };

/** Ajoute à `prev` les valeurs d'une partie lue (`outputs` : jetons produits par message). */
function mergeMeta(prev: ConversationMeta, m: ChunkMeta | undefined, outputs: Map<string, number>): ConversationMeta {
  if (!m) return prev;
  for (const o of m.outputs) outputs.set(o.id, o.tokens);
  let outputTotal = 0;
  for (const n of outputs.values()) outputTotal += n;
  const next: ConversationMeta = {
    model: m.model ?? prev.model,
    modelIdentity: m.modelIdentity ?? prev.modelIdentity,
    modelLine: m.modelLine ?? prev.modelLine,
    modelSwitch: m.modelSwitch ?? prev.modelSwitch,
    permissionMode: m.permissionMode ?? prev.permissionMode,
    permissionModeLine: m.permissionMode ? m.permissionModeLine : prev.permissionModeLine,
    usage: m.usage ?? prev.usage,
    // L'heure va avec la consommation : même réponse.
    usageAt: m.usage ? (m.usageAt ?? null) : prev.usageAt,
    cacheTtlMs: m.cacheTtlMs ?? prev.cacheTtlMs,
    outputTotal,
  };
  const same = (Object.keys(next) as (keyof ConversationMeta)[]).every((k) => next[k] === prev[k]);
  return same ? prev : next;
}

export const conversationApi = {
  read: (sessionId: string, cwd: string | null, offset: number, line: number) =>
    invoke<Chunk>("conversation_read", { sessionId, cwd, offset, line }),
  toolResult: (sessionId: string, cwd: string | null, r: ToolResultEntry) =>
    invoke<string>("tool_result_read", { sessionId, cwd, offset: r.offset, line: r.line, toolUseId: r.toolUseId }),
  subagent: (sessionId: string, cwd: string | null, toolUseId: string) => invoke<SubagentThread>("subagent_read", { sessionId, cwd, toolUseId }),
};

// ---- Fil d'un sous-agent, lu au dépliage -------------------------------------------------

/** Fil du sous-agent lancé par un appel `Task` / `Agent` (voir `subagents::Subagent`). */
export interface SubagentThread {
  /** Le fil a été retrouvé (sinon « Fil du sous-agent indisponible »). */
  found: boolean;
  /** Type d'agent (`general-purpose`, `Explore`…), s'il est connu. */
  agentType: string | null;
  /** Textes et actions du sous-agent (résultats d'outils en aperçu). */
  entries: ConversationEntry[];
  /** Seule la fin du fil est envoyée. */
  headSkipped: boolean;
  /** Le sous-agent a fini : le fil n'est plus relu. */
  finished: boolean;
  /** Résultat final (rapport du sous-agent, ou son dernier texte une fois fini). */
  result: string | null;
}

/** Fil d'un sous-agent, demandé au montage (dépliage de l'action), puis relu à chaque
 *  `conversation-changed` de la conversation tant que le sous-agent tourne.
 *  `thread` : null pendant la première lecture ; `failed` : lecture impossible. */
export function useSubagent(toolUseId: string): { thread: SubagentThread | null; failed: boolean } {
  const source = useContext(ToolResultSource);
  const [state, setState] = useState<{ thread: SubagentThread | null; failed: boolean }>({ thread: null, failed: false });
  useEffect(() => {
    if (!source) return;
    let alive = true;
    let busy = false;
    let again = false;
    let finished = false;
    const pull = async () => {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        do {
          again = false;
          try {
            const thread = await conversationApi.subagent(source.sessionId, source.cwd, toolUseId);
            if (!alive) return;
            finished = thread.finished;
            setState({ thread, failed: false });
          } catch {
            if (alive) setState((s) => (s.thread ? s : { thread: null, failed: true }));
          }
        } while (again && alive);
      } finally {
        busy = false;
      }
    };
    pull();
    const unlisten = listen<string>("conversation-changed", (e) => {
      if (e.payload === source.sessionId && !finished) pull();
    });
    return () => {
      alive = false;
      unlisten.then((f) => f());
    };
  }, [source, toolUseId]);
  return source ? state : { thread: null, failed: true };
}

// ---- Résultats d'outils chargés au dépliage ----------------------------------------------

/** Conversation affichée, pour demander le texte complet d'un résultat d'outil. */
export const ToolResultSource = createContext<{ sessionId: string; cwd: string | null } | null>(null);

/** Textes complets déjà demandés, par conversation, tant qu'elle est ouverte (`useConversation`). */
const fullResults = new Map<string, Map<string, string>>();

/** Texte complet d'un résultat d'outil : tout de suite s'il est déjà là, sinon demandé au backend.
 *  `loading` : demande en cours ; en cas d'échec, l'aperçu reste affiché (`failed`). */
export function useToolResultText(result: ToolResultEntry | undefined): { text: string; loading: boolean; failed: boolean } {
  const source = useContext(ToolResultSource);
  const cached = result?.partial && source ? fullResults.get(source.sessionId)?.get(result.toolUseId) : undefined;
  const [state, setState] = useState<{ id: string; text: string | null; failed: boolean } | null>(null);
  const needed = !!result?.partial && !!source && cached === undefined;
  useEffect(() => {
    if (!needed || !result || !source) return;
    let alive = true;
    conversationApi
      .toolResult(source.sessionId, source.cwd, result)
      .then((text) => {
        let byId = fullResults.get(source.sessionId);
        if (!byId) fullResults.set(source.sessionId, (byId = new Map()));
        byId.set(result.toolUseId, text);
        if (alive) setState({ id: result.toolUseId, text, failed: false });
      })
      .catch(() => alive && setState({ id: result.toolUseId, text: null, failed: true }));
    return () => {
      alive = false;
    };
  }, [needed, result, source]);
  if (!result) return { text: "", loading: false, failed: false };
  if (!result.partial || !source) return { text: result.text, loading: false, failed: false };
  if (cached !== undefined) return { text: cached, loading: false, failed: false };
  const mine = state?.id === result.toolUseId ? state : null;
  return { text: mine?.text ?? result.text, loading: !mine, failed: mine?.failed ?? false };
}

export interface ConversationData {
  entries: ConversationEntry[];
  /** null : pas encore lu ; false : pas encore de fichier (nouvelle conversation). */
  exists: boolean | null;
  /** Gros fichier : seule la fin est affichée. */
  headSkipped: boolean;
  /** Modèle, mode de permission et consommation (pied de conversation). */
  meta: ConversationMeta;
}

/**
 * Filet de sécurité si un évènement `conversation-changed` est manqué (relecture de la fin
 * seulement) : toutes les 3 s pendant un tour de Claude, toutes les 15 s sinon (la
 * surveillance des fichiers suffit alors ; une relecture rapide ne servirait à rien).
 */
const POLL_BUSY_MS = 3000;
const POLL_IDLE_MS = 15_000;
const pollDelay = (sessionId: string) => (getActivity(sessionId)?.state === "running" ? POLL_BUSY_MS : POLL_IDLE_MS);

/** Conversation lue dans son `.jsonl`, mise à jour à chaque écriture de Claude Code. */
export function useConversation(sessionId: string, cwd: string | null): ConversationData {
  const [data, setData] = useState<ConversationData>({ entries: [], exists: null, headSkipped: false, meta: EMPTY_META });

  useEffect(() => {
    let disposed = false;
    let busy = false;
    let again = false;
    let offset = 0;
    let line = 0;
    /** Jetons produits par réponse (identifiant du message), pour la somme. */
    const outputs = new Map<string, number>();

    /** Lit la suite du fichier ; une demande pendant une lecture relance une lecture après. */
    const pull = async () => {
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      try {
        do {
          again = false;
          const c = await conversationApi.read(sessionId, cwd, offset, line);
          if (disposed) return;
          const fresh = c.reset || offset === 0;
          const unchanged = !fresh && c.entries.length === 0;
          offset = c.offset;
          line = c.line;
          if (fresh) {
            outputs.clear();
            fullResults.delete(sessionId);
          }
          setData((d) => {
            const meta = mergeMeta(fresh ? EMPTY_META : d.meta, c.meta, outputs);
            return unchanged && d.exists === c.exists && meta === d.meta
              ? d
              : {
                  exists: c.exists,
                  headSkipped: fresh ? c.headSkipped : d.headSkipped,
                  entries: fresh ? c.entries : c.entries.length ? [...d.entries, ...c.entries] : d.entries,
                  meta,
                };
          });
        } while (again && !disposed);
      } catch {
        /* fichier momentanément illisible : la prochaine lecture réessaiera */
      } finally {
        busy = false;
      }
    };

    pull();
    const unlisten = listen<string>("conversation-changed", (e) => {
      if (e.payload === sessionId) pull();
    });
    // Relecture de secours, au rythme de l'état de la conversation : un tour qui commence
    // reprogramme tout de suite la prochaine relecture à 3 s.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        pull();
        schedule();
      }, pollDelay(sessionId));
    };
    schedule();
    let running = getActivity(sessionId)?.state === "running";
    const unsubscribe = subscribeActivity(sessionId, (a) => {
      const now = a?.state === "running";
      if (now !== running) {
        running = now;
        schedule();
      }
    });
    return () => {
      disposed = true;
      clearTimeout(timer);
      unsubscribe();
      unlisten.then((f) => f());
      fullResults.delete(sessionId);
    };
  }, [sessionId, cwd]);

  return data;
}

// ---- Regroupement pour l'affichage -----------------------------------------------------

export type ToolEntry = Extract<ConversationEntry, { kind: "tool" }>;
export type ToolResultEntry = Extract<ConversationEntry, { kind: "toolResult" }>;
export type MessageEntry = Extract<ConversationEntry, { kind: "message" }>;
export type ThinkingEntry = Extract<ConversationEntry, { kind: "thinking" }>;

/** Une action de l'agent avec son résultat (absent tant que l'outil tourne). */
export interface Action {
  tool: ToolEntry;
  result: ToolResultEntry | undefined;
}

/** Élément d'un tour de Claude : un texte, ou les actions consécutives entre deux textes. */
export type ClaudeItem =
  | { kind: "text"; key: string; entry: Extract<ConversationEntry, { kind: "assistant" }> }
  /** Raisonnement, à sa place dans la réponse (bloc repliable). */
  | { kind: "thinking"; key: string; entry: ThinkingEntry }
  | { kind: "actions"; key: string; actions: Action[] }
  /** Message envoyé à une autre conversation, avec le résultat de l'envoi. */
  | { kind: "message"; key: string; entry: MessageEntry; result: ToolResultEntry | undefined };

/**
 * Bloc affiché : message de l'utilisateur, notice, message reçu d'une autre conversation, ou
 * tour de Claude (textes, actions et messages envoyés).
 */
export type ConversationBlock =
  | { kind: "user"; key: string; entry: Extract<ConversationEntry, { kind: "user" }> }
  | { kind: "message"; key: string; entry: MessageEntry }
  | { kind: "notice"; key: string; entry: Extract<ConversationEntry, { kind: "notice" }> }
  | { kind: "claude"; key: string; items: ClaudeItem[] };

type ClaudeBlock = Extract<ConversationBlock, { kind: "claude" }>;

/**
 * Regroupement mémorisé d'une lecture à la suivante (voir `regroup`) : les éléments déjà
 * regroupés, les blocs obtenus, et de quoi rattacher la suite sans tout refaire.
 */
export interface Grouping {
  /** Éléments regroupés (tableau de `useConversation`, comparé à celui de la lecture suivante). */
  entries: ConversationEntry[];
  blocks: ConversationBlock[];
  /** Résultats lus, par identifiant d'appel (un résultat peut précéder son appel). */
  results: Map<string, ToolResultEntry>;
  /** Indice du bloc de chaque appel (action ou message envoyé), par identifiant d'appel. */
  owners: Map<string, number>;
  /** Indice du tour de Claude encore ouvert (le dernier bloc), ou null. */
  turn: number | null;
}

const EMPTY_GROUPING: Grouping = { entries: [], blocks: [], results: new Map(), owners: new Map(), turn: null };

/**
 * Regroupe les éléments lus : les réponses et actions de Claude qui se suivent forment un
 * tour, et les actions consécutives (entre deux textes) un seul groupe. Les clés ne dépendent
 * que du premier élément de chaque bloc : elles restent stables quand la suite arrive.
 */
export function groupEntries(entries: ConversationEntry[]): ConversationBlock[] {
  return regroup(null, entries).blocks;
}

/**
 * Regroupement incrémental : si `entries` prolonge les éléments de `prev` (mêmes objets, suite
 * ajoutée à la fin, comme le fait `useConversation`), seule la suite est regroupée. Les blocs
 * qu'elle ne touche pas gardent le même objet, pour que leurs composants `memo` ne soient pas
 * redessinés : seuls le tour de Claude en cours et le bloc d'une action qui reçoit son
 * résultat sont recréés. Sinon (relecture complète après un `reset`), tout est recalculé.
 * Le résultat est le même qu'un regroupement complet ; `prev` n'est jamais modifié.
 */
export function regroup(prev: Grouping | null, entries: ConversationEntry[]): Grouping {
  const old = prev?.entries ?? [];
  const continues =
    prev != null &&
    entries.length >= old.length &&
    (old.length === 0 || (entries[0] === old[0] && entries[old.length - 1] === old[old.length - 1]));
  if (prev && continues && entries.length === old.length) return prev.entries === entries ? prev : { ...prev, entries };
  const base = prev && continues ? prev : EMPTY_GROUPING;

  const blocks = base.blocks.slice();
  const results = new Map(base.results);
  const owners = new Map(base.owners);
  let turn = base.turn;
  /** Objets créés pendant ce regroupement : modifiés sur place (les autres sont d'abord copiés). */
  const fresh = new WeakSet<object>();

  /** Tour de Claude ouvert (créé au besoin), copié avant sa première modification. */
  const openTurn = (key: string): [ClaudeBlock, number] => {
    if (turn == null) {
      const t: ClaudeBlock = { kind: "claude", key, items: [] };
      fresh.add(t);
      turn = blocks.push(t) - 1;
      return [t, turn];
    }
    let t = blocks[turn] as ClaudeBlock;
    if (!fresh.has(t)) {
      t = { ...t, items: t.items.slice() };
      fresh.add(t);
      blocks[turn] = t;
    }
    return [t, turn];
  };

  /** Rattache un résultat à son appel déjà regroupé : seul le bloc de l'appel est recréé. */
  const attach = (r: ToolResultEntry) => {
    const at = owners.get(r.toolUseId);
    const b = at == null ? null : blocks[at];
    if (at == null || b?.kind !== "claude") return;
    const items = b.items.map((it): ClaudeItem => {
      if (it.kind === "message") return it.entry.id === r.toolUseId ? { ...it, result: r } : it;
      if (it.kind !== "actions" || !it.actions.some((a) => a.tool.id === r.toolUseId)) return it;
      const group = { ...it, actions: it.actions.map((a) => (a.tool.id === r.toolUseId ? { ...a, result: r } : a)) };
      fresh.add(group);
      return group;
    });
    const copy: ClaudeBlock = { ...b, items };
    fresh.add(copy);
    blocks[at] = copy;
  };

  for (let i = base.entries.length; i < entries.length; i++) {
    const e = entries[i];
    const key = `${e.line}:${i}`;
    switch (e.kind) {
      case "user":
      case "notice":
        turn = null;
        blocks.push(e.kind === "user" ? { kind: "user", key, entry: e } : { kind: "notice", key, entry: e });
        break;
      case "message": {
        if (!e.sent) {
          turn = null;
          blocks.push({ kind: "message", key, entry: e });
          break;
        }
        const [t, at] = openTurn(key);
        t.items.push({ kind: "message", key, entry: e, result: e.id ? results.get(e.id) : undefined });
        if (e.id) owners.set(e.id, at);
        break;
      }
      case "assistant":
        openTurn(key)[0].items.push({ kind: "text", key, entry: e });
        break;
      case "thinking":
        openTurn(key)[0].items.push({ kind: "thinking", key, entry: e });
        break;
      case "tool": {
        const [t, at] = openTurn(key);
        const action: Action = { tool: e, result: results.get(e.id) };
        owners.set(e.id, at);
        const n = t.items.length - 1;
        const last = t.items[n];
        if (last?.kind === "actions") {
          const group = fresh.has(last) ? last : { ...last, actions: last.actions.slice() };
          fresh.add(group);
          group.actions.push(action);
          t.items[n] = group;
        } else {
          const group: ClaudeItem = { kind: "actions", key, actions: [action] };
          fresh.add(group);
          t.items.push(group);
        }
        break;
      }
      case "toolResult":
        // Rattaché à son appel : déjà regroupé, son bloc est recréé ; sinon l'appel le trouvera.
        results.set(e.toolUseId, e);
        attach(e);
        break;
    }
  }
  return { entries, blocks, results, owners, turn };
}

// ---- Liste de tâches épinglée ----------------------------------------------------------

/** Dernière liste `TodoWrite` de la conversation (panneau épinglé en haut de la vue). */
export interface PinnedTodos {
  /** Appel `TodoWrite` d'où vient la liste (même objet d'une lecture à l'autre). */
  tool: ToolEntry;
  todos: Todo[];
  /** Toutes les tâches sont terminées et l'utilisateur a écrit depuis : panneau replié d'office. */
  settled: boolean;
}

/**
 * Dernière liste de tâches, cherchée depuis la fin (indépendamment du regroupement en blocs).
 * null s'il n'y en a pas, ou si la dernière est vide (liste effacée par Claude).
 */
export function latestTodos(entries: ConversationEntry[]): PinnedTodos | null {
  let userTurns = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.kind === "user" && !e.command) userTurns++;
    else if (e.kind === "tool" && e.name === "TodoWrite" && e.todos) {
      if (e.todos.length === 0) return null;
      const done = e.todos.every((td) => td.status === "completed");
      return { tool: e, todos: e.todos, settled: done && userTurns > 0 };
    }
  }
  return null;
}

// ---- Modification du dernier message ---------------------------------------------------

/** Outils qui modifient des fichiers (leurs effets restent après une interruption). */
const FILE_TOOLS = new Set(["Edit", "MultiEdit", "Write", "NotebookEdit"]);

/** Message de l'utilisateur qu'on peut encore modifier, et ce que l'agent a déjà fait après. */
export interface EditableMessage {
  line: number;
  uuid: string | null;
  text: string;
  /** Actions de l'agent depuis ce message (elles ne seront pas annulées). */
  actions: number;
  /** Parmi elles, celles qui ont modifié un fichier. */
  fileChanges: number;
}

/** Repère d'un message (identifiant, ou ligne à défaut). */
export function messageKey(e: { uuid: string | null; line: number }): string {
  return e.uuid ?? `l${e.line}`;
}

/**
 * Dernier message de l'utilisateur, s'il est encore modifiable : Claude n'a écrit aucun texte
 * de réponse depuis (des actions sont admises), ce n'est pas une commande `/…`, et le tour n'a
 * pas déjà été interrompu. À combiner avec l'état de la conversation (l'agent travaille).
 */
export function editableMessage(entries: ConversationEntry[]): EditableMessage | null {
  let actions = 0;
  let fileChanges = 0;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    switch (e.kind) {
      case "tool":
        actions++;
        if (FILE_TOOLS.has(e.name)) fileChanges++;
        break;
      case "toolResult":
      case "thinking": // raisonnement : pas encore de réponse écrite
        break;
      case "message":
        if (!e.sent) return null; // message reçu d'une autre conversation : nouveau tour
        actions++;
        break;
      case "user":
        return e.command ? null : { line: e.line, uuid: e.uuid, text: e.text, actions, fileChanges };
      default:
        return null; // texte de Claude ou notice (interruption, compaction…)
    }
  }
  return null;
}

/** Délai entre le collage et l'Entrée, pour que Claude Code ait fini de traiter le collage. */
const ENTER_DELAY_MS = 60;

/**
 * Envoie un message au terminal. Le texte est collé (« bracketed paste », ESC[200~ … ESC[201~)
 * pour qu'un texte sur plusieurs lignes arrive en un seul message, puis Entrée. Une commande
 * `/…` est tapée telle quelle (son menu ou son autocomplétion fonctionnent comme au clavier).
 */
export async function sendMessage(key: string, text: string): Promise<void> {
  const isCommand = text.startsWith("/");
  await ptyApi.write(key, isCommand ? text : `\x1b[200~${text.replace(/\r\n?/g, "\n")}\x1b[201~`);
  await new Promise((r) => setTimeout(r, ENTER_DELAY_MS));
  await ptyApi.write(key, "\r");
}

/**
 * Envoie la version modifiée d'un message, après l'interruption de l'agent (`sendInterrupt`).
 * Interrompu avant toute réponse, Claude Code remet le message d'origine dans sa propre zone
 * de saisie (v2.1.83) : elle est d'abord vidée, sinon le nouveau texte s'y ajouterait. Ctrl+U
 * efface jusqu'au début de la ligne, répété il efface ligne après ligne ; sur une zone vide il
 * ne fait rien (contrairement à Ctrl+C, qui quitterait Claude Code au second appui). Quelques
 * appuis de plus que de lignes couvrent une zone déjà vide ou un message réécrit entre-temps.
 */
export async function sendEditedMessage(key: string, text: string, original: string): Promise<void> {
  const lines = original.split(/\r\n?|\n/).length;
  await ptyApi.write(key, "\x15".repeat(lines * 2 + 4));
  await new Promise((r) => setTimeout(r, ENTER_DELAY_MS));
  await sendMessage(key, text);
}

/** Échap : interrompt l'agent (comme la touche Échap dans Claude Code). */
export function sendInterrupt(key: string): Promise<void> {
  return ptyApi.write(key, "\x1b");
}

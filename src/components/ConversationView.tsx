// Interface de conversation dessinée par l'app par-dessus le terminal intégré (ticket 05) :
// messages de l'utilisateur (bulles à droite), réponses de Claude (texte Markdown à gauche,
// sous une étiquette « Claude ») et ses actions, regroupées en lignes compactes
// (`ConversationActions`). Les messages entre conversations ont leur propre bulle (« Message
// de … » reçu, « Message à … » envoyé, voir src/messages.ts). La zone de saisie est `ConversationInput`.
// Les liens `http(s)` des réponses s'ouvrent dans le navigateur ; les blocs de commande
// (`bash`, `powershell`, `cmd`…) ont un bouton ▶ pour les exécuter (`CodeRunner`).

import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { draftOf, emptyInput, endEditing, loadDraft, restoreDraft, saveDraft, sendInput, startEditing, type InputContent } from "../drafts";
import { composeMessage, isImagePath, splitAttachments } from "../attachments";
import { Brain, ChevronDown, ChevronRight, CircleDot, FileDiff as FileDiffIcon, File as FileIcon, Image as ImageIcon, Inbox, ListTodo, Paperclip, Pencil, Send, SendHorizontal, Sparkle, Square, SquareCheck, TriangleAlert, X } from "lucide-react";
import {
  latestTodos,
  messageKey,
  regroup,
  type ThinkingEntry,
  type Todo,
  type Grouping,
  type ClaudeItem,
  type ConversationData,
  type ConversationEntry,
  type EditableMessage,
  type MessageEntry,
  type ToolResultEntry,
  ToolResultSource,
} from "../conversation";
import type { ChangesTurn } from "../api";
import { ConversationLinksContext, resolvePeer, useMessagingDirectory } from "../messages";
import { renderMarkdown } from "../markdown";
import { onMarkdownClick } from "../markdownLinks";
import { useHighlighter } from "../highlight";
import { GrillAnswers, grillHtml, isGrillAnswer } from "./Grill";
import { ActionGroup } from "./ConversationActions";
import type { SearchFocus } from "./GlobalSearch";
import { useSlashMenu } from "./SlashMenu";
import { useFileMenu } from "./FileMenu";
import { useReviewerMenu } from "../modules/review/ReviewerMenu";
import type { SlashEntry } from "../slashCommands";
import { AttachmentViewer } from "./AttachmentViewer";
import { CodeRunnerPortal, type RunnableBlock } from "./CodeRunner";
import { isRunnableLang } from "../runner";
import { t } from "../i18n";
import { tSplit } from "../i18n/rich";
import { baseName, formatTokens } from "../format";
import { placeTurns, turnLineText, useChangedTurns, type PlacedTurn } from "../changes";
import { markerPosition, useNewMarker, useWindowFocused } from "../newMarker";


/** Dossier de la conversation : les commandes des blocs ▶ s'y exécutent. */
const CwdContext = createContext<string | null>(null);
/** Identifiant de la conversation : copie d'une image jointe disparue (visionneuse). */
const SessionContext = createContext<string | null>(null);
/** « Voir » d'une ligne de fin de tour : ouvre les Changements sur ce tour. */
const OpenTurnContext = createContext<((turn: number) => void) | null>(null);
/** Réglage *Affichage* « Afficher le raisonnement de Claude » (fourni par App, oui par défaut). */
export const ShowThinkingContext = createContext(true);

interface Props {
  data: ConversationData;
  /** Résultat de recherche à faire défiler jusqu'à lui (ligne / uuid du message). */
  focus?: SearchFocus | null;
  /** Masquée (terminal affiché) : gardée montée pour conserver sa position de défilement. */
  hidden: boolean;
  /** Onglet affiché (ligne « Nouveau », voir src/newMarker.ts). */
  active?: boolean;
  /** Dossier de la conversation (commandes exécutées depuis les blocs de code). */
  cwd?: string | null;
  /** Identifiant de la conversation (visionneuse des pièces jointes). */
  sessionId?: string | null;
  /** Dernier message encore modifiable (Claude n'a pas commencé à répondre), ou null. */
  editable?: EditableMessage | null;
  onEdit?: (m: EditableMessage) => void;
  /** Messages remplacés par une modification (repères `messageKey`). */
  replaced?: ReadonlySet<string>;
  /** Ouvre les Changements d'un tour (stable). */
  onOpenTurn?: (turn: number) => void;
}

export function ConversationView({ data, focus, hidden, active = true, cwd = null, sessionId = null, editable = null, onEdit, replaced, onOpenTurn }: Props) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  /** Texte complet des résultats d'outils, demandé au dépliage (voir useToolResultText). */
  const resultSource = useMemo(() => (sessionId ? { sessionId, cwd } : null), [sessionId, cwd]);

  // Raisonnement masqué par le réglage : ses éléments sont retirés avant le regroupement (les
  // actions qu'il séparait restent ainsi dans un même groupe). Les objets gardés sont les mêmes :
  // le regroupement incrémental reconnaît la suite.
  const showThinking = useContext(ShowThinkingContext);
  const entries = useMemo(
    () => (showThinking ? data.entries : data.entries.filter((e) => e.kind !== "thinking")),
    [data.entries, showThinking],
  );

  // Tours de Claude et groupes d'actions consécutives, regroupés au fil des lectures : les
  // blocs déjà affichés gardent le même objet et leurs composants (`memo`) ne sont pas redessinés.
  const grouping = useRef<Grouping | null>(null);
  const blocks = useMemo(() => {
    grouping.current = regroup(grouping.current, entries);
    return grouping.current.blocks;
  }, [entries]);

  // Ligne « Nouveau » : ce qui est arrivé depuis la dernière visite.
  const focused = useWindowFocused();
  const newLine = useNewMarker(sessionId, data.entries, data.exists !== null, active && !hidden, focused);
  const marker = useMemo(() => (newLine == null ? null : markerPosition(blocks, newLine)), [blocks, newLine]);

  // Ligne de fin de tour, sous la réponse des tours qui ont changé des fichiers.
  const changed = useChangedTurns(sessionId, cwd, active);
  const turnLines = useMemo(() => placeTurns(blocks, changed), [blocks, changed]);

  // Résultat de la recherche globale attendu (voir plus bas). Effet de mise en page, déclaré
  // avant celui de la ligne « Nouveau » : celui-ci doit le voir dès le rendu qui l'apporte.
  const pendingFocus = useRef<SearchFocus | null>(null);
  useLayoutEffect(() => {
    pendingFocus.current = focus ?? null;
  }, [focus]);

  // Ligne posée en revenant : si elle est au-dessus de l'écran, on défile jusqu'à elle (lecture
  // reprise là où on l'avait laissée). Pas pendant qu'un résultat de recherche est attendu.
  useLayoutEffect(() => {
    const root = scrollRef.current;
    if (newLine == null || !root || hidden || pendingFocus.current) return;
    const show = () => {
      const el = root.querySelector<HTMLElement>(".conv-new-marker");
      if (!el) return;
      const top = el.getBoundingClientRect().top - root.getBoundingClientRect().top;
      if (top >= 0) return;
      atBottom.current = false;
      root.scrollTop += top - 8;
    };
    show();
    // Les blocs traversés n'avaient qu'une hauteur estimée : on recale une fois dessinés.
    requestAnimationFrame(() => requestAnimationFrame(show));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newLine]);

  // Liste de tâches épinglée : dernier `TodoWrite`, cherché à part dans les éléments lus.
  const pinned = useMemo(() => latestTodos(data.entries), [data.entries]);

  // `onEdit` change à chaque rendu du parent : relais stable pour ne pas redessiner les bulles.
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;
  const editMessage = useCallback((m: EditableMessage) => onEditRef.current?.(m), []);

  // Reste collé en bas quand de nouveaux éléments arrivent, si on y était déjà.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [data.entries, hidden]);

  // Les blocs hors de l'écran ne sont pas dessinés (`content-visibility: auto`, hauteur
  // estimée) : leur vraie hauteur n'est connue qu'en arrivant près d'eux, et celle des derniers
  // juste après le défilement en bas. Collé en bas, on y reste quand le contenu change de taille.
  const innerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scrollRef.current;
    const inner = innerRef.current;
    if (!el || !inner) return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    ro.observe(inner);
    return () => ro.disconnect();
  }, []);

  // Résultat de la recherche globale : défile jusqu'au message, dès qu'il est affiché.
  useEffect(() => {
    const f = pendingFocus.current;
    const root = scrollRef.current;
    if (!f || !root || hidden) return;
    const byUuid = f.uuid ? root.querySelector<HTMLElement>(`[data-uuid="${CSS.escape(f.uuid)}"]`) : null;
    const el = byUuid ?? (f.line != null ? root.querySelector<HTMLElement>(`[data-line="${f.line}"]`) : null);
    if (!el) return; // pas encore lu (ou hors de la partie affichée d'un gros fichier)
    pendingFocus.current = null;
    atBottom.current = false;
    el.scrollIntoView({ block: "center" });
    // Les blocs traversés n'avaient qu'une hauteur estimée : une fois dessinés, le message a pu
    // bouger. On recentre après deux images (blocs maintenant dessinés à leur vraie taille).
    requestAnimationFrame(() => requestAnimationFrame(() => el.isConnected && el.scrollIntoView({ block: "center" })));
    el.classList.add("search-focused");
    setTimeout(() => el.classList.remove("search-focused"), 2500);
  }, [focus, data.entries, hidden]);

  return (
    <div
      className="conversation"
      ref={scrollRef}
      style={{ visibility: hidden ? "hidden" : undefined }}
      onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      onClick={onMarkdownClick}
    >
      <OpenTurnContext.Provider value={onOpenTurn ?? null}>
      <CwdContext.Provider value={cwd}>
      <SessionContext.Provider value={sessionId}>
      <ToolResultSource.Provider value={resultSource}>
      <div className="conversation-inner" ref={innerRef}>
        {pinned && <PinnedTodos sessionKey={sessionId ?? ""} todos={pinned.todos} settled={pinned.settled} />}
        {data.headSkipped && <div className="conv-notice">{t("conversation.view.headSkipped")}</div>}
        {data.exists === false && <div className="conv-empty">{t("conversation.view.newConversation")}</div>}
        {data.exists && data.entries.length === 0 && <div className="conv-empty">{t("conversation.view.noMessages")}</div>}
        {blocks.map((b, i) => {
          const divider = marker && marker.block === i && marker.item == null ? <NewMarker key={`new-${b.key}`} /> : null;
          const block = renderBlock(b, marker && marker.block === i ? marker.item : null, turnLines.get(i));
          return divider ? [divider, block] : block;
        })}
      </div>
      </ToolResultSource.Provider>
      </SessionContext.Provider>
      </CwdContext.Provider>
      </OpenTurnContext.Provider>
    </div>
  );

  function renderBlock(b: (typeof blocks)[number], newAt: number | null, turns: PlacedTurn[] | undefined) {
          switch (b.kind) {
            case "user":
              return (
                <UserBubble
                  key={b.key}
                  entry={b.entry}
                  replaced={replaced?.has(messageKey(b.entry)) ?? false}
                  editable={editable && onEdit && editable.line === b.entry.line ? editable : null}
                  onEdit={editMessage}
                />
              );
            case "notice":
              return <Notice key={b.key} entry={b.entry} />;
            case "message":
              return <CrossMessage key={b.key} entry={b.entry} />;
            case "claude":
              return <ClaudeTurn key={b.key} items={b.items} newAt={newAt} turns={turns} />;
          }
  }
}

/** Ligne « Nouveau » : sépare ce qu'on avait vu de ce qui est arrivé depuis. */
function NewMarker() {
  return (
    <div className="conv-new-marker" role="separator">
      <span>{t("conversation.view.newMarker")}</span>
    </div>
  );
}

// Les blocs de premier niveau (bulle, notice, message reçu, tour de Claude) sont en `memo` :
// un bloc que le regroupement n'a pas recréé (voir `regroup`) n'est pas redessiné.

/** Notice de la conversation (interruption, compaction…). */
const Notice = memo(function Notice({ entry }: { entry: Extract<ConversationEntry, { kind: "notice" }> }) {
  return (
    <div className="conv-notice" data-line={entry.line} data-uuid={entry.uuid ?? undefined}>
      {entry.code === "compacted" ? t("conversation.notice.compacted") : entry.code === "interrupted" ? t("conversation.notice.interrupted") : entry.text}
    </div>
  );
});

interface BubbleProps {
  entry: Extract<ConversationEntry, { kind: "user" }>;
  /** Remplacé par une version modifiée (affiché en retrait). */
  replaced: boolean;
  /** Ce message, tant qu'il peut être modifié (sinon null). */
  editable: EditableMessage | null;
  onEdit: (m: EditableMessage) => void;
}

const UserBubble = memo(function UserBubble({ entry, replaced, editable, onEdit }: BubbleProps) {
  return (
    <div className={"conv-user" + (replaced ? " replaced" : "")} data-line={entry.line} data-uuid={entry.uuid ?? undefined}>
      {editable && (
        <button className="conv-edit-btn" onClick={() => onEdit(editable)} title={t("conversation.bubble.editTitle")}>
          <Pencil size={13} />
        </button>
      )}
      <div className="conv-user-col">
        {replaced && <span className="conv-replaced-label">{t("conversation.bubble.replaced")}</span>}
        {!entry.command && isGrillAnswer(entry.text) ? (
          <div className="conv-bubble grill-answers">
            <GrillAnswers text={entry.text} />
          </div>
        ) : entry.command ? (
          <div className="conv-bubble command">{entry.text}</div>
        ) : (
          <UserText text={entry.text} />
        )}
      </div>
    </div>
  );
});

/** Texte d'un message, ses pièces jointes (mentions `@"chemin"`) en pastilles au-dessus. */
function UserText({ text }: { text: string }) {
  const parts = useMemo(() => splitAttachments(text), [text]);
  const cwd = useContext(CwdContext);
  const sessionId = useContext(SessionContext);
  const [viewing, setViewing] = useState<string | null>(null);
  return (
    <>
      {parts.paths.length > 0 && (
        <div className="conv-bubble-attachments">
          {parts.paths.map((p, i) => (
            <button key={i} type="button" className="conv-attachment clickable" title={t("conversation.attachment.title", { path: p })} onClick={() => setViewing(p)}>
              {isImagePath(p) ? <ImageIcon size={14} /> : <FileIcon size={14} />}
              <span className="conv-attachment-name">{baseName(p)}</span>
            </button>
          ))}
        </div>
      )}
      {parts.text && <div className="conv-bubble">{parts.text}</div>}
      {viewing && <AttachmentViewer path={viewing} sessionId={sessionId} cwd={cwd} onClose={() => setViewing(null)} />}
    </>
  );
}

const AssistantText = memo(function AssistantText({ line, uuid, text }: { line: number; uuid: string | null; text: string }) {
  // Série de questions (skill « grilling ») : une carte par question.
  // `hl` : rendu refait en couleur quand le moteur de coloration est chargé.
  const hl = useHighlighter();
  const html = useMemo(() => grillHtml(text) ?? renderMarkdown(text), [text, hl]);
  const ref = useRef<HTMLDivElement>(null);
  const cwd = useContext(CwdContext);
  const [blocks, setBlocks] = useState<RunnableBlock[]>([]);

  // Blocs de code : chacun est enveloppé (`.code-block`) et reçoit, sous son `<pre>`, un
  // emplacement où `CodeRunner` dessine son bouton « Copier » et, pour un bloc de commande
  // (`.runnable`), son bouton ▶ et son terminal. Refait quand le HTML change (React le
  // remplace alors en entier).
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const found: RunnableBlock[] = [];
    root.querySelectorAll<HTMLElement>("pre > code").forEach((code, i) => {
      const lang = /(?:^|\s)language-([\w+-]+)/.exec(code.className)?.[1] ?? "";
      const pre = code.parentElement!;
      let wrap = pre.parentElement!;
      if (!wrap.classList.contains("code-block")) {
        wrap = document.createElement("div");
        wrap.className = "code-block";
        pre.replaceWith(wrap);
        wrap.appendChild(pre);
      }
      wrap.classList.toggle("runnable", isRunnableLang(lang));
      let host = wrap.querySelector<HTMLElement>(":scope > .code-runner");
      if (!host) {
        host = document.createElement("div");
        host.className = "code-runner";
        wrap.appendChild(host);
      }
      found.push({ id: `${uuid ?? `l${line}`}-${i}`, lang, code: (code.textContent ?? "").replace(/\n$/, ""), host });
    });
    setBlocks(found);
  }, [html, uuid, line]);

  return (
    <>
      <div ref={ref} className="conv-assistant markdown" data-line={line} data-uuid={uuid ?? undefined} dangerouslySetInnerHTML={{ __html: html }} />
      {blocks.map((b) => (
        <CodeRunnerPortal key={b.id} block={b} cwd={cwd} />
      ))}
    </>
  );
});

/** Ligne de fin de tour : ce que le tour a modifié. */
function TurnLine({ turn }: { turn: ChangesTurn }) {
  const open = useContext(OpenTurnContext);
  const { stats } = turn;
  if (!stats) return null;
  return (
    <div className="conv-turn-line">
      <FileDiffIcon size={13} />
      <span title={stats.uncertain === stats.files ? t("changes.uncertainHelp") : undefined}>{turnLineText(stats)}</span>
      {open && (
        <button className="link-btn" onClick={() => open(turn.id)} title={t("changes.line.viewTitle")}>
          {t("changes.line.view")}
        </button>
      )}
    </div>
  );
}

const sameTurns = (a: PlacedTurn[] = [], b: PlacedTurn[] = []) => a.length === b.length && a.every((x, i) => x.item === b[i].item && x.turn === b[i].turn);

interface ClaudeTurnProps {
  items: ClaudeItem[];
  /** Ligne « Nouveau » avant cet élément. */
  newAt: number | null;
  /** Lignes de fin de tour. */
  turns: PlacedTurn[] | undefined;
}

/** Tour de Claude : étiquette « Claude », puis ses textes et groupes d'actions. */
const ClaudeTurn = memo(function ClaudeTurn({ items, newAt, turns }: ClaudeTurnProps) {
  return (
    <div className="conv-claude">
      <div className="conv-claude-head">
        <span className="conv-claude-avatar">
          <Sparkle size={10} />
        </span>
        Claude
      </div>
      {items.map((it, i) => [
        i === newAt ? <NewMarker key={`new-${it.key}`} /> : null,
        it.kind === "text" ? (
          <AssistantText key={it.key} line={it.entry.line} uuid={it.entry.uuid} text={it.entry.text} />
        ) : it.kind === "message" ? (
          <CrossMessage key={it.key} entry={it.entry} result={it.result} />
        ) : it.kind === "thinking" ? (
          <ThinkingBlock key={it.key} entry={it.entry} />
        ) : (
          <ActionGroup key={it.key} actions={it.actions} />
        ),
        turns?.map((x) => x.item === i && <TurnLine key={`turn-${x.turn.id}`} turn={x.turn} />),
      ])}
    </div>
  );
}, (a, b) => a.items === b.items && a.newAt === b.newAt && sameTurns(a.turns, b.turns));

/**
 * Raisonnement de Claude, à sa place dans la réponse : replié par défaut, discret. Sans
 * `data-uuid` : la recherche globale n'y pointe jamais, le texte de la même ligne doit rester
 * la cible.
 */
const ThinkingBlock = memo(function ThinkingBlock({ entry }: { entry: ThinkingEntry }) {
  const [open, setOpen] = useState(false);
  const html = useMemo(() => (open ? renderMarkdown(entry.text) : ""), [open, entry.text]);
  return (
    <div className={"conv-thinking" + (open ? " open" : "")}>
      <button className="conv-thinking-head" onClick={() => setOpen((o) => !o)} title={open ? t("conversation.thinking.collapse") : t("conversation.thinking.expand")}>
        {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        <Brain size={12} />
        {t("conversation.thinking.label")}
      </button>
      {open && <div className="conv-thinking-text markdown" dangerouslySetInnerHTML={{ __html: html }} />}
      {open && entry.truncated && <div className="conv-message-more">{t("conversation.thinking.truncated")}</div>}
    </div>
  );
});

/**
 * Liste de tâches épinglée : choix ouvert / replié de l'utilisateur, par conversation, pour la
 * session. Il vaut pour l'état « terminée » où il a été fait : quand toutes les tâches sont
 * terminées depuis un tour, le panneau se replie de lui-même (toujours dépliable).
 */
const todosOpen = new Map<string, { open: boolean; settled: boolean }>();

const PinnedTodos = memo(function PinnedTodos({ sessionKey, todos, settled }: { sessionKey: string; todos: Todo[]; settled: boolean }) {
  const [choice, setChoice] = useState(() => todosOpen.get(sessionKey));
  const open = choice && choice.settled === settled ? choice.open : !settled;
  const toggle = () => {
    const next = { open: !open, settled };
    todosOpen.set(sessionKey, next);
    setChoice(next);
  };
  const done = todos.filter((td) => td.status === "completed").length;
  const current = todos.find((td) => td.status === "in_progress");
  return (
    <div className={"conv-todos" + (open ? " open" : "")}>
      <button className="conv-todos-head" onClick={toggle} title={open ? t("conversation.todos.collapse") : t("conversation.todos.expand")}>
        {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
        <ListTodo size={13} />
        <span className="conv-todos-title">{t("conversation.todos.title")}</span>
        <span className="conv-todos-count">{t("conversation.todos.count", { done, total: todos.length })}</span>
        {!open && current && <span className="conv-todos-current">{current.activeForm ?? current.content}</span>}
      </button>
      {open && (
        <ul className="conv-todos-list">
          {todos.map((td, i) => {
            const state = td.status === "completed" ? "done" : td.status === "in_progress" ? "current" : "pending";
            return (
              <li key={i} className={"conv-todo " + state}>
                {state === "done" ? <SquareCheck size={13} /> : state === "current" ? <CircleDot size={13} /> : <Square size={13} />}
                <span>{state === "current" ? (td.activeForm ?? td.content) : td.content}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
});

/** Au-delà, un message qui a un résumé est replié (le résumé reste visible). */
const MESSAGE_FOLD_CHARS = 400;

/**
 * Message entre conversations : bulle distincte « Message de … » (reçu, à gauche) ou
 * « Message à … » (envoyé par Claude, dans son tour). Le nom de l'autre conversation est
 * cliquable quand elle est connue ; sinon son nom de messagerie brut est affiché.
 */
const CrossMessage = memo(function CrossMessage({ entry, result }: { entry: MessageEntry; result?: ToolResultEntry }) {
  const links = useContext(ConversationLinksContext);
  const self = useContext(SessionContext);
  const names = useMessagingDirectory();
  const hl = useHighlighter();
  const html = useMemo(() => renderMarkdown(entry.text), [entry.text, hl]);
  const [open, setOpen] = useState(!entry.summary || entry.text.length <= MESSAGE_FOLD_CHARS);
  const peerId = resolvePeer(names, entry.peer, entry.timestamp);
  const id = peerId && peerId !== self ? peerId : null;
  const title = id && links ? links.titleOf(id) : null;
  const label = title ?? (entry.sent ? entry.peer : (entry.peerName ?? entry.peer));
  const [before, after] = tSplit(entry.sent ? "conversation.message.sent" : "conversation.message.received", "name");
  return (
    <div className={"conv-message " + (entry.sent ? "sent" : "received")} data-line={entry.line} data-uuid={entry.uuid ?? undefined}>
      <div className="conv-message-head">
        {entry.sent ? <Send size={12} /> : <Inbox size={12} />}
        {before.trim() && <span>{before.trim()}</span>}
        {id && title && links ? (
          <button className="link-btn" onClick={() => links.open(id)} title={t("conversation.message.openPeer", { title })}>
            <em>{label}</em>
          </button>
        ) : (
          <em title={entry.peer}>{label}</em>
        )}
        {after.trim() && <span>{after.trim()}</span>}
        {result?.isError && (
          <span className="conv-message-error" title={result.text}>
            {t("conversation.message.notDelivered")}
          </span>
        )}
      </div>
      {entry.summary && (
        <button className="conv-message-summary" onClick={() => setOpen((o) => !o)} title={open ? t("conversation.message.collapse") : t("conversation.message.expand")}>
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
          {entry.summary}
        </button>
      )}
      {open && <div className="conv-message-text markdown" dangerouslySetInnerHTML={{ __html: html }} />}
      {open && entry.truncated && <div className="conv-message-more">{t("conversation.message.truncated")}</div>}
    </div>
  );
});

/** Pièce jointe en attente dans la zone de saisie. */
interface Attachment {
  id: number;
  path: string;
  name: string;
  /** Aperçu (images collées). */
  preview?: string;
}

let nextAttachmentId = 1;

const toAttachments = (paths: string[]): Attachment[] => paths.map((path) => ({ id: nextAttachmentId++, path, name: baseName(path) }));

const readDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });

/** Image collée → fichier temporaire (côté Rust), chemin renvoyé. */
async function savePastedImage(file: File): Promise<Attachment> {
  const ext = file.type.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "png";
  const path = await invoke<string>("save_pasted_image", new Uint8Array(await file.arrayBuffer()), { headers: { "x-ext": ext } });
  return { id: nextAttachmentId++, path, name: baseName(path), preview: await readDataUrl(file) };
}

/**
 * Envoi refusé avec une explication pour l'utilisateur (ex. reviewer inconnu après
 * `/pair-review`) : `onSend` la lève, le message s'affiche sous la zone de saisie et le texte
 * y reste. Les autres erreurs d'envoi gardent aussi le texte, sans message.
 */
export class InputError extends Error {}

interface InputProps {
  /** `claude` tourne dans le terminal : on peut envoyer. */
  enabled: boolean;
  onSend: (text: string) => Promise<void>;
  onStop: () => void;
  /** Mise au point de la zone (conversation affichée). */
  autoFocus: boolean;
  /** Dossier et identifiant de la conversation : commandes `/…` proposées (SlashMenu). */
  cwd?: string | null;
  sessionId?: string | null;
  /** Message en cours de modification : son texte est mis dans la zone, un bandeau l'indique. */
  editing?: EditableMessage | null;
  /** Abandon de la modification (Échap ou ✕) : le brouillon d'avant revient. */
  onCancelEdit?: () => void;
  /** L'utilisateur tape un message (règle « conversation ancienne », voir src/suggestions.ts). */
  onTyping?: () => void;
  /** La zone contient un texte ou une pièce jointe, ou n'en contient plus. */
  onDraft?: (draft: boolean) => void;
  /** Commandes de l'app proposées dans le menu `/…` (ex. `/pair-review`). */
  appCommands?: SlashEntry[];
  /** Module Review activé : menu des reviewers après `/pair-review `, dont la dernière ligne
   *  ouvre l'onglet Review des réglages (`create` : « Créer un reviewer… ») (absent : pas de menu). */
  onManageReviewers?: (create: boolean) => void;
  /** Alerte avant envoi quand le cache a probablement expiré (voir src/cacheWarning.ts). */
  cacheGuard?: CacheGuard;
  /** Chaque changement de valeur met la zone au point (refus d'une permission : la consigne
   *  s'écrit ici, voir PermissionCard). */
  focusSignal?: number;
}

/** Alerte « cache expiré » de la zone de saisie : la décision vient de `cacheWarningTokens`. */
interface CacheGuard {
  /** Jetons qui seraient relus sans cache si on envoyait maintenant, ou null (pas d'alerte). */
  tokens: () => number | null;
  /** Hand off de la conversation (action existante), absent s'il n'est pas proposé. */
  onHandoff?: () => void;
  /** Raison pour laquelle le hand off est indisponible (null : disponible). */
  handoffDisabled?: string | null;
  /** « Ne plus prévenir pour cette conversation ». */
  onMute: () => void;
}

export function ConversationInput({ enabled, onSend, onStop, autoFocus, cwd = null, sessionId = null, editing = null, onCancelEdit, onTyping, onDraft, appCommands, onManageReviewers, cacheGuard, focusSignal }: InputProps) {
  /** Texte et pièces jointes, et le brouillon mis de côté pendant une modification (src/drafts.ts). */
  const [input, setInput] = useState<InputContent<Attachment>>(emptyInput);
  const { text, attachments } = input;
  const setText = useCallback((v: string) => setInput((s) => ({ ...s, text: v })), []);
  const setAttachments = (f: (l: Attachment[]) => Attachment[]) => setInput((s) => ({ ...s, attachments: f(s.attachments) }));
  /** Conversation dont le brouillon a été relu : rien n'est enregistré avant. */
  const [draftLoaded, setDraftLoaded] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  /** Envoi refusé (voir `InputError`), effacé dès que le texte change. */
  const [inputError, setInputError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const slash = useSlashMenu({ text, setText, cwd, sessionId, inputRef: ref, appCommands });
  const files = useFileMenu({ text, setText, cwd, inputRef: ref });
  const reviewers = useReviewerMenu({ text, setText, cwd, inputRef: ref, onManage: onManageReviewers, onPickDefault: slash.dismiss });

  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  useEffect(() => {
    // La zone vient d'être réaffichée : le focus attend qu'elle soit visible.
    if (focusSignal) requestAnimationFrame(() => ref.current?.focus());
  }, [focusSignal]);

  // Brouillon de la conversation : relu à l'ouverture de l'onglet, puis enregistré à chaque
  // changement (peu après la frappe).
  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    void loadDraft(sessionId).then((saved) => {
      if (cancelled) return;
      if (saved) setInput((s) => restoreDraft(s, { text: saved.text, attachments: toAttachments(saved.paths) }));
      if (saved?.missing.length) setInputError(t("conversation.input.draftFilesMissing", { count: saved.missing.length, names: saved.missing.map(baseName).join(", ") }));
      setDraftLoaded(sessionId);
    });
    return () => {
      cancelled = true;
    };
  }, [sessionId]);
  useEffect(() => {
    if (sessionId && draftLoaded === sessionId) saveDraft(sessionId, draftOf(input));
  }, [sessionId, draftLoaded, input]);

  // Début de modification : le texte et les pièces jointes du message remplacent le brouillon
  // (gardé de côté), curseur à la fin. Fin, message relancé ou non : le brouillon revient.
  const editingKey = editing ? messageKey(editing) : null;
  useEffect(() => {
    if (!editing) {
      setInput(endEditing);
      return;
    }
    const parts = splitAttachments(editing.text);
    setInput((s) => startEditing(s, { text: parts.text, attachments: toAttachments(parts.paths) }));
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingKey]);

  // Hauteur ajustée au texte (jusqu'à une limite, puis défilement).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [text]);

  const addPaths = (paths: string[]) =>
    setAttachments((a) => [
      ...a,
      ...toAttachments(paths.filter((p) => !a.some((x) => x.path === p))),
    ]);

  // Fichiers glissés depuis l'explorateur : le webview donne leurs chemins ; pris en compte
  // quand le curseur est au-dessus de cette zone de saisie (visible).
  const addPathsRef = useRef(addPaths);
  addPathsRef.current = addPaths;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  useEffect(() => {
    let off: (() => void) | null = null;
    let cancelled = false;
    getCurrentWebview()
      .onDragDropEvent((e) => {
        if (e.payload.type !== "drop" || !enabledRef.current) return;
        const rect = wrapRef.current?.getBoundingClientRect();
        if (!rect || rect.width === 0) return;
        const x = e.payload.position.x / window.devicePixelRatio;
        const y = e.payload.position.y / window.devicePixelRatio;
        if (x >= rect.left && x <= rect.right && y >= rect.top - 40 && y <= rect.bottom) addPathsRef.current(e.payload.paths);
      })
      .then((fn) => (cancelled ? fn() : (off = fn)))
      .catch(() => {});
    return () => {
      cancelled = true;
      off?.();
    };
  }, []);

  const pickFiles = async () => {
    try {
      const r = await openFileDialog({ multiple: true, title: t("conversation.input.pickFilesDialog") });
      if (r) addPaths(Array.isArray(r) ? r : [r]);
    } catch {
      /* dialogue annulé ou indisponible */
    }
    ref.current?.focus();
  };

  // Ctrl+V : une image du presse-papiers (capture d'écran) devient une pièce jointe ; le texte
  // collé garde son comportement habituel.
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.items]
      .filter((i) => i.kind === "file" && i.type.startsWith("image/"))
      .map((i) => i.getAsFile())
      .filter((f): f is File => !!f);
    if (!files.length) return;
    if (!e.clipboardData.getData("text/plain")) e.preventDefault();
    Promise.all(files.map(savePastedImage))
      .then((added) => setAttachments((a) => [...a, ...added]))
      .catch(() => {});
  };

  const canSend = !!(text.trim() || attachments.length);
  useEffect(() => onDraft?.(canSend), [onDraft, canSend]);
  /** Carte « cache expiré » affichée : jetons à relire, et la case « Ne plus prévenir ». */
  const [cacheCard, setCacheCard] = useState<number | null>(null);
  const [cacheMute, setCacheMute] = useState(false);
  const closeCacheCard = () => {
    if (cacheMute) cacheGuard?.onMute();
    setCacheCard(null);
    setCacheMute(false);
  };

  /** `force` : « Envoyer quand même » (pas de nouvelle alerte). Les commandes `/…` ne sont pas
   *  arrêtées : la plupart ne passent pas par le modèle. */
  const send = async (force = false) => {
    const trimmed = text.trim();
    if (!canSend || !enabled || sending) return;
    if (!force && cacheGuard && !trimmed.startsWith("/")) {
      const tokens = cacheGuard.tokens();
      if (tokens != null) {
        setCacheCard(tokens);
        return;
      }
    }
    setSending(true);
    setInputError(null);
    try {
      await sendInput(() => onSend(composeMessage(trimmed, attachments.map((a) => a.path))), setInput, !!editing);
    } catch (e) {
      /* terminal fermé entre-temps, envoi refusé : le texte reste dans la zone */
      if (e instanceof InputError) setInputError(e.message);
    } finally {
      setSending(false);
      ref.current?.focus();
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Menu des commandes `/…` ou des fichiers `@…` ouvert : il prend ↑ ↓ Tab Entrée Échap.
    if (slash.onKeyDown(e) || reviewers.onKeyDown(e) || files.onKeyDown(e)) return;
    if (e.key === "Escape" && cacheCard != null) {
      e.preventDefault();
      closeCacheCard();
      return;
    }
    if (e.key === "Escape" && editing) {
      e.preventDefault();
      onCancelEdit?.();
      return;
    }
    // Entrée envoie, Maj+Entrée va à la ligne.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  return (
    <>
    {editing && (
      <div className="conv-edit-banner">
        <Pencil size={13} />
        <span className="conv-edit-title">{t("conversation.input.editBanner")}</span>
        {editing.actions > 0 && (
          <span className="conv-edit-warn">
            <TriangleAlert size={12} />
            {t("conversation.input.editWarning", { actions: editing.actions, fileChanges: editing.fileChanges })}
          </span>
        )}
        <button className="btn small ghost" onClick={onCancelEdit} title={t("conversation.input.cancelEditTitle")}>
          <X size={12} />
        </button>
      </div>
    )}
    {cacheCard != null && cacheGuard && enabled && (
      <div className="conv-cache-card" role="alert">
        <span className="conv-cache-card-title">
          <TriangleAlert size={13} />
          {t("conversation.input.cacheWarning", { tokens: formatTokens(cacheCard) })}
        </span>
        <span className="conv-cache-card-help">{t("conversation.input.cacheWarningHelp")}</span>
        <div className="conv-cache-card-actions">
          <label className="checkbox">
            <input type="checkbox" checked={cacheMute} onChange={(e) => setCacheMute(e.target.checked)} />
            {t("conversation.input.cacheMute")}
          </label>
          <button className="btn small ghost" onClick={() => { closeCacheCard(); ref.current?.focus(); }}>
            {t("common.cancel")}
          </button>
          {cacheGuard?.onHandoff && (
            <button
              className="btn small"
              disabled={!!cacheGuard.handoffDisabled}
              title={cacheGuard.handoffDisabled ?? undefined}
              onClick={() => { closeCacheCard(); cacheGuard.onHandoff?.(); }}
            >
              {t("suggestions.action.handOff")}
            </button>
          )}
          <button className="btn small primary" onClick={() => { closeCacheCard(); send(true); }}>
            {t("conversation.input.cacheSendAnyway")}
          </button>
        </div>
      </div>
    )}
    <div className="conv-input" ref={wrapRef}>
      {enabled && slash.menu}
      {enabled && reviewers.menu}
      {enabled && files.menu}
      {attachments.length > 0 && (
        <div className="conv-attachments">
          {attachments.map((a) => (
            <span key={a.id} className="conv-attachment" title={a.path}>
              <span className="conv-attachment-open" onClick={() => setViewing(a.path)} title={t("conversation.attachment.title", { path: a.path })}>
                {a.preview ? <img src={a.preview} alt="" /> : <FileIcon size={14} />}
                <span className="conv-attachment-name">{a.name}</span>
              </span>
              <button type="button" onClick={() => setAttachments((l) => l.filter((x) => x.id !== a.id))} title={t("conversation.input.removeAttachment")}>
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      {viewing && <AttachmentViewer path={viewing} sessionId={sessionId} cwd={cwd} onClose={() => { setViewing(null); ref.current?.focus(); }} />}
      <button className="btn small" onClick={pickFiles} disabled={!enabled} title={t("conversation.input.attachTitle")}>
        <Paperclip size={13} />
      </button>
      <textarea
        ref={ref}
        rows={1}
        value={text}
        placeholder={enabled ? t("conversation.input.placeholder") : t("conversation.input.placeholderDisabled")}
        disabled={!enabled}
        onChange={(e) => {
          setText(e.target.value);
          setInputError(null);
          slash.onSelect(e);
          reviewers.onSelect(e);
          files.onSelect(e);
          onTyping?.();
        }}
        onKeyDown={onKeyDown}
        onSelect={(e) => {
          slash.onSelect(e);
          reviewers.onSelect(e);
          files.onSelect(e);
        }}
        onPaste={onPaste}
      />
      <button className="btn small" onClick={onStop} disabled={!enabled} title={t("conversation.input.stopTitle")}>
        <Square size={12} /> {t("conversation.input.stop")}
      </button>
      <button className="btn small primary" onClick={() => send()} disabled={!enabled || !canSend || sending} title={t("conversation.input.sendTitle")}>
        <SendHorizontal size={13} /> {editing ? t("conversation.input.resend") : t("conversation.input.send")}
      </button>
      {inputError && (
        <div className="conv-input-error" role="alert">
          <TriangleAlert size={12} /> {inputError}
        </div>
      )}
    </div>
    </>
  );
}

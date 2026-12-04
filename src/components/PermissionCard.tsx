// Carte de permission (ADR 0008, voir src/permissionPrompt.ts) : la demande de permission de
// Claude Code affichée dans la conversation, à la place de la zone de saisie (comme
// ConfirmCard). Ce qui est demandé vient du hook `PermissionRequest` (commande, fichier et
// différence de code, URL, arguments d'un outil MCP…) ; les options sont celles que Claude
// Code affiche dans le terminal, avec leur libellé exact.
//
// Seul un clic répond : aucune option n'a le focus par défaut, les chiffres 1-9 ne marchent
// que quand la carte a le focus, et « Ouvrir le terminal » reste toujours possible.

import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Loader2, ShieldQuestion, SquareTerminal } from "lucide-react";
import type { ConversationEntry, DiffLine } from "../conversation";
import { DiffView, toolDisplay } from "./ConversationActions";
import { hasDiff, isNegativeOption, permissionContent, type PermissionPrompt, type PermissionRequest } from "../permissionPrompt";
import { t } from "../i18n";

interface Props {
  /** Boîte lue sur l'écran du terminal (null : pas encore reconnue). */
  prompt: PermissionPrompt | null;
  /** Demande transmise par le hook (null : ancien fichier d'état, ou notification seule). */
  request: PermissionRequest | null;
  /** Réponse envoyée, en attente de Claude Code : boutons grisés. */
  answered: boolean;
  /** Clic sur une option (index à partir de 0). */
  onAnswer: (index: number) => void;
  /** Échap dans la carte : refus, comme au clavier. */
  onCancel: () => void;
  onOpenTerminal: () => void;
}

/** Différence de code calculée par le backend (même rendu que dans la conversation). */
function useDiff(request: PermissionRequest | null): { lines: DiffLine[]; truncated: boolean } | null {
  const key = useMemo(() => (request && hasDiff(request) ? JSON.stringify([request.toolName, request.toolInput]) : null), [request]);
  const [diff, setDiff] = useState<{ key: string; lines: DiffLine[]; truncated: boolean } | null>(null);
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const [name, input] = JSON.parse(key) as [string, unknown];
    invoke<ConversationEntry>("conversation_tool_preview", { name, input })
      .then((e) => {
        if (!cancelled && e.kind === "tool" && e.diff) setDiff({ key, lines: e.diff, truncated: e.diffTruncated });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [key]);
  return diff && diff.key === key ? diff : null;
}

function Content({ request, prompt }: { request: PermissionRequest | null; prompt: PermissionPrompt | null }) {
  const content = request ? permissionContent(request) : null;
  const diff = useDiff(request);
  if (!content) {
    // Rien de lisible dans la demande : le contenu de la boîte, tel qu'à l'écran.
    return prompt && prompt.details.length > 0 ? <pre className="permission-code">{prompt.details.join("\n")}</pre> : null;
  }
  switch (content.kind) {
    case "command":
      return (
        <>
          <pre className="permission-code">{content.command}</pre>
          {content.description && <div className="permission-detail">{content.description}</div>}
        </>
      );
    case "file":
      return (
        <>
          <div className="permission-path">{content.path}</div>
          {diff && diff.lines.length > 0 && <DiffView lines={diff.lines} truncated={diff.truncated} path={content.path} />}
        </>
      );
    case "web":
      return (
        <>
          <div className="permission-path">{content.url}</div>
          {content.prompt && <div className="permission-detail">{content.prompt}</div>}
        </>
      );
    case "search":
      return <div className="permission-path">{content.query}</div>;
    case "text":
      return <pre className="permission-code wrap">{content.text}</pre>;
    case "json":
      return <pre className="permission-code">{content.json}</pre>;
  }
}

export function PermissionCard({ prompt, request, answered, onAnswer, onCancel, onOpenTerminal }: Props) {
  const tool = request ? toolDisplay(request.toolName, "").label : prompt?.title || null;
  const disabled = answered || !prompt;
  return (
    <div
      className="permission-card"
      role="alertdialog"
      aria-label={t("conversation.permission.label")}
      // Focus possible (clic dans la carte) pour les raccourcis, jamais donné d'office.
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        if (e.key === "Escape" && !disabled) {
          e.preventDefault();
          onCancel();
          return;
        }
        const n = /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
        if (n >= 0 && prompt && n < prompt.options.length && !disabled) {
          e.preventDefault();
          onAnswer(n);
        }
      }}
    >
      <div className="permission-head">
        <ShieldQuestion size={14} />
        <span className="permission-label">{t("conversation.permission.label")}</span>
        {tool && <span className="permission-tool">{tool}</span>}
      </div>
      <div className="permission-body">
        <Content request={request} prompt={prompt} />
        {request?.truncated && <div className="permission-detail">{t("conversation.permission.truncated")}</div>}
      </div>
      {prompt ? (
        <>
          <div className="permission-question">{prompt.question}</div>
          <div className="permission-options">
            {prompt.options.map((o, i) => (
              <button
                key={i}
                className={"permission-option" + (isNegativeOption(o) ? " negative" : "")}
                disabled={disabled}
                onClick={() => onAnswer(i)}
                title={t("conversation.permission.optionTitle", { n: i + 1 })}
              >
                <span className="permission-num">{i + 1}</span>
                <span className="permission-option-label">{o}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="permission-status">
          <Loader2 size={13} className="spin" /> {t("conversation.permission.reading")}
        </div>
      )}
      <div className="permission-foot">
        {answered && (
          <span className="permission-status">
            <Loader2 size={13} className="spin" /> {t("conversation.permission.waiting")}
          </span>
        )}
        <button className="btn small ghost" onClick={onOpenTerminal} title={t("conversation.permission.openTerminalTitle")}>
          <SquareTerminal size={13} /> {t("conversation.permission.openTerminal")}
        </button>
      </div>
    </div>
  );
}

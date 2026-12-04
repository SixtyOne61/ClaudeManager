// Export Markdown d'une conversation (conversation-vivante 08) : boîte d'enregistrement, puis
// la commande `conversation_export` relit tout le `.jsonl` et écrit le fichier (voir
// src-tauri/src/export.rs). Les libellés du fichier suivent la langue de l'interface.

import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { t } from "./i18n";

/** Noms réservés de Windows (avec ou sans extension, ils ne peuvent pas nommer un fichier). */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** Nom de fichier proposé : titre sans caractères interdits, raccourci, suivi de `.md`. */
export function exportFileName(title: string): string {
  let name = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .replace(/[. ]+$/, "");
  if (!name) name = "conversation";
  if (RESERVED.test(name)) name += "_";
  return name + ".md";
}

export interface ExportTarget {
  sessionId: string;
  /** Répertoire de travail (aide à trouver le fichier ; chemins des actions écrits relativement). */
  cwd: string | null;
  title: string;
  /** Nom affiché du projet. */
  project: string | null;
}

/** Demande où enregistrer, puis exporte. Renvoie le chemin écrit, ou null si l'utilisateur annule. */
export async function exportConversation(target: ExportTarget): Promise<string | null> {
  const path = await save({
    title: t("conversation.export.dialogTitle"),
    defaultPath: exportFileName(target.title),
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  if (!path) return null;
  await invoke("conversation_export", {
    sessionId: target.sessionId,
    cwd: target.cwd,
    path,
    title: target.title,
    project: target.project,
    labels: {
      project: t("conversation.export.project"),
      date: t("conversation.export.date"),
      user: t("conversation.export.user"),
      assistant: t("conversation.export.assistant"),
      sentTo: t("conversation.export.sentTo"),
      receivedFrom: t("conversation.export.receivedFrom"),
    },
  });
  return path;
}

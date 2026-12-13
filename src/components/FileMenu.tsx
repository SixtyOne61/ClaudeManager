// Menu `@…` au-dessus de la zone de saisie, même présentation que le menu `/…` (SlashMenu) :
// il s'ouvre quand le mot avant le curseur commence par `@`, liste les fichiers du dossier de la
// conversation filtrés en flou pendant la frappe, se parcourt au clavier (↑ ↓, Tab ou Entrée
// pour insérer, Échap pour fermer) ou à la souris. Le choix remplace `@requête` par
// `@chemin/relatif ` et n'envoie rien.

import type { RefObject } from "react";
import { applyFilePick, cachedFiles, loadFiles, mentionQuery, rankFiles, toFileEntries, type FileEntry, type FileList } from "../fileMentions";
import { t } from "../i18n";
import { CompletionList, useCompletionMenu } from "./CompletionMenu";

/** Résultats affichés au plus (le filtrage porte sur toute la liste). */
const MAX_SHOWN = 50;

const NO_FILES: FileList = { files: [], truncated: false };

const rank = (list: FileList, query: string) => rankFiles(toFileEntries(list.files), query, MAX_SHOWN);

interface Options {
  text: string;
  setText: (t: string) => void;
  /** Dossier de la conversation (null : pas de menu). */
  cwd: string | null;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}

export function useFileMenu({ text, setText, cwd, inputRef }: Options) {
  const m = useCompletionMenu({
    text,
    setText,
    inputRef,
    detect: (text, caret) => (cwd ? mentionQuery(text, caret)?.query ?? null : null),
    source: {
      key: cwd ?? "",
      empty: NO_FILES,
      cached: () => (cwd ? cachedFiles(cwd) : undefined),
      load: () => (cwd ? loadFiles(cwd) : Promise.resolve(NO_FILES)),
    },
    rank,
    apply: (f: FileEntry, text, caret) => {
      const mention = mentionQuery(text, caret);
      return mention && applyFilePick(text, mention.start, caret, f.path);
    },
  });

  const menu = m.open ? (
    <CompletionList
      items={m.items}
      selected={m.selected}
      onHover={m.setSelected}
      onPick={m.pick}
      ariaLabel={t("slash.files.ariaLabel")}
      itemKey={(f) => f.path}
      empty={m.items.length === 0 && (m.loading ? t("slash.files.loading") : t("slash.files.noMatch"))}
      help={
        <>
          {t("slash.files.help")}
          {m.list.truncated && " · " + t("slash.files.truncated")}
        </>
      }
      renderItem={(f) => (
        <>
          <span className="slash-name" title={f.path}>
            {f.label}
          </span>
          <span className="slash-desc" title={f.path}>
            {f.path.length > f.label.length ? f.path.slice(0, f.path.length - f.label.length) : ""}
          </span>
        </>
      )}
    />
  ) : null;

  return { open: m.open, onKeyDown: m.onKeyDown, onSelect: m.onSelect, menu };
}

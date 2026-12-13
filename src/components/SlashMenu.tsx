// Menu des commandes `/…` au-dessus de la zone de saisie, comme dans Claude Code :
// il s'ouvre quand le texte avant le curseur est `/…` en début de saisie (même si un message
// suit déjà), se filtre pendant la frappe, se parcourt au clavier (↑ ↓, Tab ou Entrée pour
// compléter, Échap pour fermer) ou à la souris. Compléter remplace le nom tapé par `/nom `,
// garde la suite du message et n'envoie rien.

import { useCallback, type RefObject } from "react";
import { applySlashPick, cachedSlashCommands, filterSlashCommands, loadSlashCommands, slashArgumentHint, slashDescription, slashQuery, sourceLabel, withAppCommands, type SlashEntry } from "../slashCommands";
import { t } from "../i18n";
import { CompletionList, useCompletionMenu } from "./CompletionMenu";

/** Au-delà, la liste est coupée (le filtrage reste possible). */
const MAX_SHOWN = 200;

const NO_APP_COMMANDS: SlashEntry[] = [];

interface Options {
  text: string;
  setText: (t: string) => void;
  cwd: string | null;
  sessionId: string | null;
  /** Zone de saisie : position du curseur, replacé après un choix. */
  inputRef: RefObject<HTMLTextAreaElement | null>;
  /** Commandes de l'app (interceptées avant Claude Code), ajoutées à la liste. */
  appCommands?: SlashEntry[];
}

export function useSlashMenu({ text, setText, cwd, sessionId, inputRef, appCommands = NO_APP_COMMANDS }: Options) {
  const rank = useCallback(
    (entries: SlashEntry[], query: string) => filterSlashCommands(withAppCommands(entries, appCommands), query).slice(0, MAX_SHOWN),
    [appCommands],
  );
  const m = useCompletionMenu({
    text,
    setText,
    inputRef,
    detect: slashQuery,
    source: {
      key: `${cwd}\n${sessionId}`,
      empty: [],
      cached: () => cachedSlashCommands(cwd, sessionId),
      load: () => loadSlashCommands(cwd, sessionId),
    },
    rank,
    apply: (e, text, caret) => applySlashPick(text, caret, e.name),
  });

  const menu = m.open ? (
    <CompletionList
      items={m.items}
      selected={m.selected}
      onHover={m.setSelected}
      onPick={m.pick}
      ariaLabel={t("slash.menu.ariaLabel")}
      itemKey={(e) => e.name}
      itemClass={(e) => (e.source === "app" ? " app" : "")}
      empty={m.items.length === 0 && (m.loading ? t("slash.menu.loading") : t("slash.menu.noMatch"))}
      help={t("slash.menu.help")}
      renderItem={(e) => {
        const description = slashDescription(e);
        const hint = slashArgumentHint(e);
        return (
          <>
            <span className="slash-name">
              /{e.name}
              {hint && <span className="slash-hint"> {hint}</span>}
            </span>
            <span className="slash-desc" title={description}>
              {description}
            </span>
            <span className={"slash-source " + e.source}>{sourceLabel(e.source)}</span>
          </>
        );
      }}
    />
  ) : null;

  // `dismiss` ferme le menu comme Échap (texte remis à `/pair-review` par le menu des reviewers).
  return { open: m.open, onKeyDown: m.onKeyDown, onSelect: m.onSelect, menu, dismiss: m.dismiss };
}

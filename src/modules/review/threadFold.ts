// Fils repliés ou dépliés (.scratch/lisibilite-review/spec.md, « Fils compacts ») : la règle, à
// part de l'affichage (ThreadView.tsx).
//
// - isUnfolded(fil, choix)   déplié ? Le choix de l'utilisateur l'emporte sur la règle
// - previewText(markdown)    début d'un message sur une ligne, sans les marques du Markdown

import { Marked, type Token, type Tokens } from "marked";
import type { ReviewThread } from "../../api";

/** Fils dépliés (true) ou repliés (false) par l'utilisateur, par identifiant. */
export type ThreadFolds = Map<string, boolean>;

/** Sans choix de l'utilisateur, seuls les fils ouverts bloquants sont dépliés. */
export function isUnfolded(thread: ReviewThread, folds: Pick<ThreadFolds, "get">): boolean {
  return folds.get(thread.id) ?? (thread.status === "open" && thread.severity === "blocking");
}

/** Longueur au plus d'un aperçu : bien plus que ce qu'une ligne affiche. */
const PREVIEW_MAX = 300;

const marked = new Marked({ gfm: true });

export function previewText(markdown: string): string {
  const text = blocks(marked.lexer(markdown)).replace(/\s+/g, " ").trim();
  return text.length > PREVIEW_MAX ? text.slice(0, PREVIEW_MAX) + "…" : text;
}

const blocks = (tokens: Token[]): string => tokens.map(plain).join(" ");
const inline = (tokens: Token[]): string => tokens.map(plain).join("");

function plain(token: Token): string {
  switch (token.type) {
    case "list":
      return blocks((token as Tokens.List).items);
    case "list_item":
    case "blockquote":
      return blocks(token.tokens ?? []);
    case "table": {
      const { header, rows } = token as Tokens.Table;
      return [header, ...rows].flat().map((cell) => inline(cell.tokens)).join(" ");
    }
    case "br":
      return " ";
    default:
      if ("tokens" in token && token.tokens) return inline(token.tokens);
      return "text" in token ? String(token.text) : "";
  }
}

// Rendu Markdown des réponses de l'agent.
//
// `marked` (analyse, sans dépendance) puis `DOMPurify` (nettoyage du HTML produit) : deux
// petites bibliothèques embarquées dans l'app, aucune ressource réseau, la politique de
// sécurité de la fenêtre ne change pas. Le texte vient de l'agent : le HTML brut qu'il
// pourrait contenir est nettoyé (pas de script, d'image, de formulaire ni de style). Les
// liens `http(s)` s'ouvrent dans le navigateur, les autres ne sont pas suivis (voir
// `ConversationView`). La classe `language-…` des blocs de code est gardée : elle dit si un
// bloc est une commande exécutable (bouton ▶, voir `CodeRunner`).
//
// Coloration syntaxique (voir `highlight.ts`) : quand le moteur est chargé, les blocs dont
// le langage est connu sont colorés au rendu (`<span class="hljs-…">`) ; sinon le premier
// bloc rencontré lance son chargement et reste brut. Le cache distingue les deux rendus ;
// les composants abonnés (`useHighlighter`) refont leur rendu une fois le moteur chargé.

import { Marked } from "marked";
import DOMPurify from "dompurify";
import { getHighlighter, infoLang, keptClasses, loadHighlighter } from "./highlight";

const marked = new Marked({ gfm: true, breaks: true, async: false });

marked.use({
  renderer: {
    code({ text, lang }) {
      const name = infoLang(lang);
      if (!name || name === "text" || name === "plaintext") return false;
      const hl = getHighlighter();
      if (!hl) {
        void loadHighlighter();
        return false;
      }
      if (!hl.getLanguage(name)) return false;
      const body = hl.highlight(text.replace(/\n$/, ""), { language: name, ignoreIllegals: true }).value;
      return `<pre><code class="hljs language-${name.replace(/[^\w+-]/g, "")}">${body}\n</code></pre>\n`;
    },
  },
});

// Seule exception aux attributs interdits : les classes de `keptClasses` (`language-…` d'un
// `<code>`, `hljs` / `hljs-…` de la coloration) ; les autres classes sont retirées.
DOMPurify.addHook("uponSanitizeAttribute", (node, data) => {
  if (data.attrName !== "class") return;
  const kept = keptClasses(node.nodeName, data.attrValue);
  if (kept) {
    data.attrValue = kept;
    data.forceKeepAttr = true;
  }
});

/**
 * Cache des rendus, du moins récemment lu au plus récent (ordre d'insertion de la `Map`) :
 * une lecture remet l'entrée à la fin, la plus ancienne sort quand le cache est plein. Les
 * messages d'une conversation ouverte, relus à chaque rendu, restent donc en cache.
 */
const cache = new Map<string, string>();
const CACHE_MAX = 2000;

/** Valeur en cache, remise en tête des plus récentes. */
function cacheGet(key: string): string | undefined {
  const hit = cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
  }
  return hit;
}

function cacheSet(key: string, value: string) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
}

const SANITIZE = {
  FORBID_TAGS: ["img", "style", "form", "input", "button", "iframe", "object", "embed", "video", "audio", "svg", "math"],
  FORBID_ATTR: ["style", "class", "id"],
};

/** HTML nettoyé d'un texte Markdown. */
export function renderMarkdown(text: string): string {
  // Rendu brut et rendu coloré sont mis en cache séparément.
  const key = (getHighlighter() ? "h" : "-") + text;
  const hit = cacheGet(key);
  if (hit !== undefined) return hit;
  const raw = marked.parse(text) as string;
  const html = DOMPurify.sanitize(raw, SANITIZE);
  cacheSet(key, html);
  return html;
}

/** HTML nettoyé d'une ligne de Markdown (titre) : emphase et code, sans paragraphe. */
export function renderMarkdownInline(text: string): string {
  return DOMPurify.sanitize(marked.parseInline(text) as string, SANITIZE);
}

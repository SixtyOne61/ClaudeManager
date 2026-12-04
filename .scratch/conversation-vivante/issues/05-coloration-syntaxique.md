# Coloration syntaxique des blocs de code

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Coloration des blocs de code des réponses (`markdown.ts`) et des différences de code (Edit/Write, `ConversationActions.tsx`) avec **highlight.js** (cœur + une sélection de langages courants : ts/js/tsx, rust, python, c/cpp, csharp, json, yaml, toml, bash, powershell, sql, html/xml, css, markdown, diff, go, java). Pas de Shiki (trop lourd).
- Chargement paresseux (`import()` dynamique) pour ne pas alourdir le démarrage.
- Thème aux couleurs de l'app, via des variables CSS de `styles.css`, lisible en clair comme en sombre si l'app a les deux.
- DOMPurify garde les `span class="hljs-…"` produits (adapter le hook `uponSanitizeAttribute` : seules les classes `hljs` / `hljs-*` et `language-*`).
- Le bouton ▶ (`CodeRunner`) et la copie continuent de fonctionner (le texte copié est le texte brut).
- Bouton « Copier » sur chaque bloc de code s'il n'existe pas déjà.

## Vérifications

- `npm run build` (vérifier la taille du bundle principal, la coloration est dans un morceau séparé), `npm run i18n:check`, rendu dans `npm run dev`.

## Comments

- **Moteur** : `src/hljs.ts` (cœur highlight.js 11 + bash, c, cpp, csharp, css, diff, go, ini (toml), java, javascript, json, markdown, powershell, python, rust, sql, typescript (tsx), xml (html), yaml), chargé seulement par `import()` depuis `src/highlight.ts` au premier bloc de code d'un langage nommé (ou à la première différence d'un fichier reconnu). Pas de détection automatique : langage absent ou inconnu → bloc brut.
- **Bundle** (`npm run build`) : avant, `index` 1 072,20 kB (gzip 302,57 kB) ; après, `index` 1 076,84 kB (gzip 304,31 kB) et morceau séparé `hljs` 90,96 kB (gzip 30,12 kB). CSS 65,84 → 67,00 kB.
- **Markdown** (`markdown.ts`) : rendu de `code` de `marked` surchargé ; moteur chargé → `<pre><code class="hljs language-x">` coloré, sinon rendu d'origine (et chargement lancé). Le cache distingue rendu brut et rendu coloré ; `AssistantText` et `CrossMessage` s'abonnent (`useHighlighter`) et refont leur rendu au chargement. Les autres usages de `renderMarkdown` (Grill, hubs, revue, pièces jointes) prennent la couleur à leur prochain rendu.
- **DOMPurify** : le hook `uponSanitizeAttribute` passe par `keptClasses` (testée) : `language-…` sur `<code>`, `hljs` / `hljs-…`, et le suffixe de sous-portée de highlight.js (`function_`, `class_`) seulement à côté d'une classe `hljs-…` ; les autres classes d'un même attribut sont retirées.
- **Différences de code** (`ConversationActions.tsx`, `DiffView`) : langage d'après l'extension de `tool.path` (`langFromPath`) ; chaque modification est colorée d'un seul tenant côté ancien et côté nouveau (commentaires et chaînes sur plusieurs lignes corrects), puis découpée en lignes (`splitHighlightedLines`, `highlightDiff`).
- **Copier / ▶** : tous les blocs d'une réponse sont maintenant enveloppés (`.code-block`) ; les blocs de commande (`.runnable`) gardent copie + terminal externe + ▶, les autres reçoivent un bouton « Copier » seul (`CodeCopy` dans `CodeRunner.tsx`, même clé i18n `tools.runner.copy`). Le texte copié/exécuté est le `textContent` du bloc, donc le texte brut. Identifiants de blocs inchangés (rang parmi tous les blocs).
- **Thème** : variables `--code-*` dans `:root` de `styles.css` (l'app n'a qu'un thème sombre).
- **Faux backend** : réponse de démonstration enrichie de blocs `ts`, `rust` et `json` ; la différence de `menu.js` est colorée en JavaScript.
- **Non vérifié** : rendu visuel dans `npm run dev` / l'app (pas de serveur lancé) ; DOMPurify n'est pas testé en Vitest (pas d'environnement DOM), seule la fonction de filtrage des classes l'est.

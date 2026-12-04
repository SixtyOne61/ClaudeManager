# Coloration syntaxique des blocs de code

Status: ready-for-agent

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

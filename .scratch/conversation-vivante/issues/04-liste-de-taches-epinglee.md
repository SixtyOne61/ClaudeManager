# Liste de tâches (TodoWrite) épinglée

Status: resolved

Spec : [../spec.md](../spec.md)

## Constat

L'appel `TodoWrite` n'est résumé qu'en « N tâche(s) » (`conversation.rs` ~l.643, `ConversationActions.tsx`).

## Ce qu'on veut

- Le backend transmet la liste complète de chaque `TodoWrite` (contenu, statut `pending` / `in_progress` / `completed`, `activeForm` si présent), dans un champ dédié de l'entrée outil.
- Un panneau compact épinglé en haut de la conversation (repliable, état mémorisé par conversation pendant la session) montre la **dernière** liste : cases cochées, tâche en cours mise en avant (texte `activeForm`), compteur « 3/7 ».
- Masqué quand aucune liste n'existe, ou quand toutes les tâches sont terminées depuis plus d'un tour (repli automatique, toujours dépliable).
- Dans le fil, la ligne d'action TodoWrite reste compacte.

## Vérifications

- Tests Rust de l'extraction ; `cargo test`, `npm run build`, `npm run i18n:check` ; `devMock.ts` avec une liste.

## Comments

Fait (avec le ticket 03, mêmes fichiers).

- `conversation.rs` : champ `todos` de `Entry::Tool`, seulement pour `TodoWrite` (absent du JSON sinon) : `Todo { content, status, activeForm }`. Tâche sans texte ignorée, statut absent → `pending`, liste illisible → vide. Le titre « N tâche(s) » reste.
- `conversation.ts` : `latestTodos(entries)` cherche le dernier `TodoWrite` depuis la fin, à part du regroupement en blocs. Dernière liste vide (effacée) → rien. `settled` : toutes les tâches terminées **et** au moins un message de l'utilisateur (hors commande `/…`) depuis → repli automatique.
- `ConversationView.tsx` : `PinnedTodos` (memo ; props stables : liste de l'entrée, booléen, clé de conversation) en tête de `.conversation-inner`, `position: sticky`, hors des blocs à `content-visibility`. Compteur « 2/4 », tâche en cours mise en avant (texte `activeForm`), tâches terminées cochées et barrées ; replié, la ligne montre la tâche en cours. Choix ouvert / replié mémorisé par conversation pour la session (Map du module), valable pour l'état « terminé » où il a été fait : une liste qui se termine se replie d'elle-même, toujours dépliable.
- `ConversationActions.tsx` : la ligne TodoWrite du fil reste compacte (« Tâches 2/4 ») ; ses détails listent les tâches (`[x]`, `[~]`, `[ ]`).
- Tests : Rust `todo_write_keeps_the_full_list` ; Vitest `latestTodos` (dernière liste, absence, repli).
- `devMock.ts` : deux TodoWrite dans la conversation de démonstration (le dernier : 2 terminées, 1 en cours, 1 à faire).

Aucun `TodoWrite` dans les sessions locales relevées (versions récentes de Claude Code) : le format suivi est celui de l'outil (`input.todos[]` avec `content`, `status`, `activeForm`). À vérifier à la main : rendu et collage en haut au défilement dans `npm run dev` (non lancé ici).

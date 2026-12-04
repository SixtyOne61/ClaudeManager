# Liste de tâches (TodoWrite) épinglée

Status: ready-for-agent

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

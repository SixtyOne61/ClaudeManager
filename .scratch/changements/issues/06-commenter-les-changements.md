# Commenter dans les Changements

Status: done
Blocked by: 04

Spec : [../spec.md](../spec.md), « Commentaires »

## Ce qu'on veut

- Fils de commentaire hors review, enregistrés par conversation. Réutiliser l'ancrage, l'envoi et la lecture de réponse de la review (`review/threads.rs`, `ThreadView.tsx`, file de l'auteur), sans créer de fausse review.
- Mêmes règles : un fil suit ses lignes, devient obsolète si son code disparaît, et seul l'utilisateur le résout.
- Conversation fermée ou en veille : le commentaire la rouvre, comme l'envoi d'un message. Une permission ou une question en attente : il patiente dans la file.
- Commentaires bloqués pendant la boucle automatique d'une review, avec la raison affichée.
- Fils supprimés avec les photos de la conversation.

## Vérifications

- Tests Rust des fils hors review ; tests de la review inchangés.
- À la main : commenter pendant un tour, puis redémarrer l'app et retrouver le fil.

## Comments

- Cœur : `src-tauri/src/changes_threads.rs`, fils dans `turns/<conversation>/threads.json`, donc supprimés avec les photos (en Perforce aussi, où il n'y a que ce fichier). Règles communes avec la review par le trait `ThreadList` de `review/threads.rs`.
- Interface : `src/changeThreads.ts`. Affichage partagé avec la review : `modules/review/CommentedFile.tsx` et `ThreadView.tsx`, chaque fenêtre fournissant un `ThreadHost`.
- Les commentaires partent de la fenêtre principale : fermer celle des Changements ne perd pas ceux qui attendent. Après avoir quitté l'app, un fil sans réponse reste affiché avec **Renvoyer** ; rien n'est renvoyé sans clic.
- Un verrou commun aux fenêtres empêche un commentaire et un message de review de partir en même temps vers la même conversation.
- Un fil garde le texte affiché des lignes commentées : il se place bien même si l'agent les a déplacées entre-temps, ou s'il porte sur un tour passé. Si ce code n'existe plus, il est cité dans le message envoyé.
- « Obsolète » est décidé sur l'étendue « toute la conversation » seulement.
- 10 : `api.changesAddComment` puis `send` (`useThreadQueue`) créent et envoient un fil ; le texte tapé est composé par `prompt` dans `changes_threads.rs`.

Vérifié sur le faux backend (`npm run dev`) : commenter une plage, réponse sur place, même fil dans un tour, résoudre. Reste à essayer dans l'app installée : commenter pendant un tour, redémarrer et retrouver le fil ; conversation fermée ou en veille ; review en cours ; fenêtre de review, dont le code d'affichage des fils a été déplacé.

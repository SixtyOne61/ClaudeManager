# Commenter dans les Changements

Status: ready-for-agent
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

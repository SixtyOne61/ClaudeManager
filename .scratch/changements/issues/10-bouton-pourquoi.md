# Bouton Pourquoi ?

Status: done
Blocked by: 06, 09

Spec : [../spec.md](../spec.md), « Relecture guidée »

## Ce qu'on veut

- Bouton **Pourquoi ?** sur un bloc : crée un fil et envoie une question toute faite avec le fichier et les lignes, en demandant d'expliquer le choix sans modifier de fichier.
- La réponse s'affiche dans le fil, où l'on peut continuer.
- L'infobulle dit que la question consomme des jetons.
- Un second clic sur le même bloc rouvre le fil existant.

## Vérifications

- Tests : texte envoyé (fr, en), fil existant rouvert.
- À la main : la réponse arrive sans modification de fichier.

## Comments

- Le bouton est au même endroit que « Raison » : un par suite de lignes changées, y compris sans raison connue. Fichier ajouté ou supprimé : une seule question, sur le fichier. Lignes seulement supprimées : la question les cite (20 au plus). Pas de bouton sur un binaire, ni pendant la boucle automatique d'une review.
- Le fil porte `question` (`review/state.rs`). Le message tapé (`changes_threads.rs`, `prompt`) n'invite alors pas à corriger ; la suite du fil est un commentaire ordinaire. La question n'est pas présentée comme une demande de l'utilisateur (reviewer, « Raison »).
- « Même bloc » : même question, sur les mêmes lignes ; pour des lignes supprimées, à défaut, le même code cité, si un seul bloc du diff l'a supprimé. Si le code du bloc a changé, ou si la langue de l'interface a changé, un clic pose une nouvelle question. Un fil résolu est déplié, pas rouvert : seul l'utilisateur change son état.

Vérifié sur le faux backend : double clic (une seule question), second clic (fil replié rouvert), fichier ajouté. Reste à essayer dans l'app installée : la réponse d'une vraie conversation arrive dans le fil, sans modification de fichier.

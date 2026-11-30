# Fenêtre de diff de la review

Status: ready-for-agent
Blocked by: 01, 04

## Ce qu'on veut

Une fenêtre Tauri séparée pour relire la changelist cible (spec, « Fenêtre de diff »).

## Comportement attendu

- **Ouverture** : à la fin de la boucle, ou depuis la conversation de l'auteur (« Ouvrir la review »).
- **Contenu**
  - liste des fichiers avec leur état ;
  - diff côte à côte ou unifié (sur la base de `DiffView`) ;
  - binaires listés sans diff ;
  - en p4, sélecteur de changelist cible.
- **Encart « Hors changelist » (p4)**, avec les boutons « Ajouter » et « Tout ajouter ».
- **Message de commit ou description de la CL** : proposé par l'auteur (l'app le lui demande à l'ouverture si aucun n'existe), puis modifiable.
- **Rafraîchissement** à chaque fin de tour de l'auteur, en gardant la position de lecture.

## Vérifications

- Vérification manuelle avec le skill `run`, sur un dépôt git et un workspace p4.

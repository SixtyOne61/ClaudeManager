# Fenêtre de diff de la review

Status: resolved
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

## Comments

Fait :
- **La fenêtre** : `src/modules/review/window.ts`. C'est une fenêtre Tauri `review-<auteur>` chargée avec `index.html?review=<auteur>`, et `main.tsx` affiche alors `ReviewWindow` au lieu de l'app. La capacité couvre `review-*` et autorise la création de fenêtres.
- **Son contenu** : `ReviewWindow.tsx` et `diff.ts` (lecture du diff unifié, affichage côte à côte). On y trouve :
  - la liste des fichiers, et tous les diffs les uns sous les autres (cliquer un fichier y fait défiler) ;
  - l'affichage unifié ou côte à côte, mémorisé ;
  - en p4, le sélecteur de changelist et l'encart « Hors changelist » (chargé à part, sans bloquer l'affichage) ;
  - le message de commit.
- **`turns.ts`** : `talk` relance au besoin le terminal de l'auteur (dans la fenêtre de diff, son onglet peut être fermé). C'est aussi là que vit la **file d'attente de l'auteur**, partagée avec le ticket 06.
- **Message de commit** : demandé à l'auteur à l'ouverture s'il n'existe pas encore, en passant par la file. Commandes `review_commit_request` et `review_commit_read`, puis `review_set_commit_message` quand l'utilisateur le modifie.
- **Ouverture de la fenêtre** : automatique à la fin de la boucle, ou par « Ouvrir la review » dans le bandeau de l'auteur.
- **Correction annexe** : `pty::on_window_event` ne concerne plus que la fenêtre principale. Sans cela, fermer la fenêtre de review aurait été bloqué dès qu'un terminal tourne.
- **Vérification visuelle** : à faire avec l'essai de bout en bout, après les tickets 06 et 07.

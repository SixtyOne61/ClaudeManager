# Fils compacts

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md), « Fils compacts »

## Ce qu'on veut

- Fil replié sur une ligne : gravité ou émetteur, début du premier message, nombre de réponses, état. Toute la ligne est cliquable, sauf ses boutons.
- Dépliés d'office : fils ouverts bloquants. Les autres sont repliés, y compris les obsolètes.
- Un fil que l'utilisateur vient d'ouvrir ou auquel il vient de répondre reste déplié. Résoudre replie, rouvrir déplie.
- Zone de réponse affichée par « Répondre », ou d'office si un texte y est déjà commencé.
- Vaut pour la review et les Changements. « Pourquoi ? » continue de déplier son fil et d'y amener.

## Pistes

- `ThreadView.tsx` : `open` est un état local, perdu quand le fil est redessiné ailleurs après un ré-ancrage. Le garder dans `ThreadHost`, comme `typed`.
- La règle « déplié d'office » dans une fonction pure, à part du composant.
- Le début du message est du Markdown : l'afficher sans ses marques.
- Accessibilité : la ligne s'active aussi au clavier, avec `aria-expanded`.

## Vérifications

- Tests de la règle : bloquant ouvert, suggestion, détail, fil de l'utilisateur, résolu, obsolète, choix de l'utilisateur gardé après un rafraîchissement.
- `devMock.ts` ne simule aucune review (`review_list` renvoie une liste vide) : ajouter de quoi afficher `?review=<auteur>` avec des fils de chaque gravité et de chaque état, sans casser `recoverOrphanLoops` au démarrage. Les tickets suivants s'en servent.
- À l'œil : trois remarques proches laissent le code lisible, en unifié et côte à côte.

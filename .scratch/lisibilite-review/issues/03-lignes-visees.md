# Lignes visées marquées

Status: ready-for-agent
Blocked by: 01

Spec : [../spec.md](../spec.md), « Lignes visées »

## Ce qu'on veut

- Un trait dans la marge du nouveau fichier, sur toutes les lignes affichées d'un fil ouvert, de la couleur de sa gravité ou de celle de l'utilisateur.
- Recouvrement : la gravité la plus haute l'emporte, dans l'ordre bloquant, suggestion, utilisateur, détail.
- Rien pour un fil résolu, obsolète ou sur le fichier entier.
- Vaut pour la review et les Changements.

## Pistes

- `LineSlots` (`DiffView.tsx`) reçoit déjà `selected` par ligne : ajouter la marque de la même façon.
- Dans les Changements limités à un tour, les numéros de lignes d'un fil sont ceux de la conversation entière : `placeThread` replace le fil dans les lignes affichées. La marque doit suivre ce placement, pas `thread.lines`.
- Le trait doit se distinguer de la sélection en cours (`.review-row.selected`) et laisser le bouton « + » utilisable.
- La couleur ne porte pas seule l'information : la gravité est écrite sur le fil.

## Vérifications

- Tests : plage dont une partie n'est pas affichée, recouvrement de deux gravités, fil résolu, fil déplacé dans un tour.
- À l'œil : thèmes clair et sombre, unifié et côte à côte.

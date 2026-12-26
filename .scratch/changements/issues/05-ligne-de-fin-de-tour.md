# Ligne de fin de tour

Status: done
Blocked by: 04

Spec : [../spec.md](../spec.md), « Accès »

## Ce qu'on veut

- Sous la réponse, en fin de tour : nombre de fichiers, lignes ajoutées et retirées, bouton **Voir** qui ouvre la fenêtre sur ce tour.
- Présente aussi sur les tours passés qui ont une photo. Pas de ligne si rien n'a changé.
- S'il n'y a que des fichiers d'origine incertaine, la ligne le dit.
- Le calcul ne retarde ni l'affichage de la réponse ni le passage à l'état *à toi*.
- En Perforce, rien : on n'y connaît pas le détail par tour.

## Vérifications

- Tests : accords au singulier et au pluriel (fr, en), aucun changement, origine incertaine seule.
- À la main : une longue conversation défile aussi bien qu'avant.

## Comments

- Affichage dans `ConversationView.tsx` (`TurnLine`), logique dans `src/changes.ts` (`useChangedTurns`, `placeTurns`, `turnLineText`).
- `changes_turns` renvoie aussi `replyLines` (première et dernière lignes du `.jsonl` écrites par Claude pendant le tour) et `stats.uncertain`. La ligne se place après le dernier élément de cette réponse, même au milieu d'un bloc quand le tour suivant s'est ouvert sans message. Un tour sans réponse n'a pas de ligne.
- Calcul à part, au premier affichage de l'onglet puis à chaque fin de tour. La fin de tour est annoncée avant la photo de fin : la liste est relue après 1,5 s, puis encore deux fois au plus tant que la photo manque.
- `openChangesWindow` prend un tour. Fenêtre déjà ouverte : l'étendue lui est envoyée par l'évènement `changes-scope`. L'action **Changements** la remet sur toute la conversation.

Défilement mesuré sur le faux backend (conversation de 3 000 éléments, 188 lignes, Chrome sans fenêtre) : 17,9 ms par image en médiane et 18,8 ms au 95e centile avec les lignes, 18,1 et 18,8 ms sans.

Reste à essayer dans l'app installée : **Voir** quand la fenêtre est fermée, puis déjà ouverte sur une autre étendue, et le défilement d'une vraie longue conversation. Au premier affichage après un démarrage, les lignes des anciens tours d'une très longue conversation peuvent mettre quelques secondes à apparaître : leurs totaux ne sont gardés qu'en mémoire.

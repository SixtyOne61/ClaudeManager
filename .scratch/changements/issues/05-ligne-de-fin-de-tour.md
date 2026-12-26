# Ligne de fin de tour

Status: ready-for-agent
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

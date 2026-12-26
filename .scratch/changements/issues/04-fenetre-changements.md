# Fenêtre Changements

Status: ready-for-agent
Blocked by: 02

Spec : [../spec.md](../spec.md), « Fenêtre »

## Ce qu'on veut

- Extraire de `ReviewWindow.tsx` l'affichage commun (liste des fichiers, diff, modes, blancs, fichier entier, outil externe), utilisé par les deux fenêtres. La review ne change pas d'aspect ni de comportement.
- Une fenêtre par conversation, ramenée au premier plan si elle est déjà ouverte. Lui donner les mêmes permissions Tauri que celle de la review.
- Sélecteur d'étendue : toute la conversation (défaut) ou un tour.
- Groupe **Origine incertaine**, déplié, avec une phrase qui l'explique.
- Rafraîchissement à la fin de chaque tour. États vides et erreurs lisibles.
- Action **Changements** sur la conversation et dans la palette, absente sans git. Le ticket 03 l'ouvre à Perforce.
- README et textes fr et en.

## Vérifications

- Tests existants de la review.
- À la main : module Review désactivé, la fenêtre s'ouvre ; une review en cours garde sa propre fenêtre.

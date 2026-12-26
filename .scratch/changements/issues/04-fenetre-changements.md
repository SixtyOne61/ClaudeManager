# Fenêtre Changements

Status: done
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

## Comments

Pour les tickets suivants :

- Affichage commun dans `src/components/DiffView.tsx` (textes `diff.*`), fenêtre dans `ChangesWindow.tsx`, ouverture dans `src/changes.ts`.
- 03 : `useHasChanges` décide si l'action est proposée (git seulement aujourd'hui). `DiffFiles` a un emplacement `aside` pour l'encart « Hors changelist ».
- 05 : `openChangesWindow` n'accepte pas encore de tour. Une fenêtre déjà ouverte est seulement ramenée au premier plan : il faudra lui transmettre le tour.
- 06 : `FileDiff` prend des `slots` pour placer les fils entre les lignes, `DiffFiles` des `actions` par fichier.
- Outil de diff externe : commande `changes_open_external_diff`. Un binaire déjà modifié avant la photo n'a pas de version de départ gardée : « Ouvrir le diff » n'y est pas proposé.

Vérifié sur le faux backend (`npm run dev`), pas dans l'app installée : l'ouverture réelle de la fenêtre, son retour au premier plan, le module Review désactivé et une review en cours restent à essayer à la main.

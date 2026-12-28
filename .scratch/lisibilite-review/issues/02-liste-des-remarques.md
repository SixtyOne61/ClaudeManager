# Liste des remarques et navigation

Status: ready-for-agent
Blocked by: 01

Spec : [../spec.md](../spec.md), « Liste des remarques »

## Ce qu'on veut

- Dans la colonne de gauche de la review, au-dessus des fichiers : les fils ouverts, avec gravité, fichier et ligne, début du message.
- Ordre : bloquants, suggestions, fils de l'utilisateur, détails ; puis ordre des fichiers et des lignes.
- Résolus et obsolètes : une ligne repliée avec leur nombre.
- Un clic déplie le fil et l'amène à l'écran.
- **N** et **P** : fil ouvert suivant et précédent. Le fil courant est marqué dans la liste.
- Pas de liste quand la review n'a aucun fil.

## Pistes

- `ThreadHost.focused` et `onFocused` font déjà « déplier et amener à l'écran » pour « Pourquoi ? » ; la fenêtre de review ne les fournit pas encore.
- Le tri, et le choix du fil suivant ou précédent, dans des fonctions pures.
- Touches : reprendre les gardes de la touche **L** dans `DiffView.tsx` (frappe en cours, modificateurs, répétition).
- Un fil sur un fichier sorti du diff est affiché en tête : la liste doit y mener aussi.

## Vérifications

- Tests : ordre avec toutes les gravités, fil sur le fichier entier, fil hors du diff, suivant et précédent aux extrémités, fil courant résolu entre-temps.
- `npm run i18n:check` : textes en français et en anglais.
- À l'œil : la liste reste utilisable avec 30 remarques sans repousser les fichiers hors de l'écran.

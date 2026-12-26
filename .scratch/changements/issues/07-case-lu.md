# Case Lu par fichier

Status: done
Blocked by: 04

Spec : [../spec.md](../spec.md), « Relecture guidée »

## Ce qu'on veut

- Case **Lu** sur chaque fichier, retenue par conversation avec une empreinte du diff lu.
- Fichier lu : replié. Si son diff change : décoché, avec « Modifié depuis ta lecture ».
- « Blancs ignorés » ou « fichier entier » ne décochent rien : l'empreinte se calcule sur le diff normal.
- En-tête : « 3 lus sur 8 ». Raccourci clavier pour marquer le fichier affiché et passer au suivant.
- La case n'apparaît que pour l'étendue « toute la conversation ».

## Vérifications

- Tests : lu puis modifié, lu puis inchangé après un autre tour, options d'affichage, redémarrage.

## Comments

- Cœur : `src-tauri/src/changes_read.rs`, dans `turns/<conversation>/read.json`, donc supprimé avec les photos (en Perforce aussi). `changes_files` renvoie pour chaque fichier l'empreinte actuelle (`fingerprint`) et celle qui a été lue (`read`) ; la fenêtre les compare (`readState` dans `src/changes.ts`).
- L'empreinte porte sur l'état du fichier et son diff normal, sans l'en-tête, où le chemin affiché peut changer (worktree). Pour un binaire : date et taille. La case enregistre l'empreinte du diff affiché, pas celle du disque au moment du clic.
- Un changement de blancs seuls décoche le fichier, même s'ils sont ignorés à l'affichage.
- Un fichier qui revient au diff déjà lu redevient lu.
- Raccourci : touche **L**, sans effet pendant la frappe. Elle marque le fichier en haut de la zone de lecture et va au suivant pas encore lu ; sur un fichier déjà lu, elle passe seulement au suivant.
- Le repli se trouve dans `DiffView.tsx` (`Reading`) : à étendre pour le repli d'office du ticket 08.

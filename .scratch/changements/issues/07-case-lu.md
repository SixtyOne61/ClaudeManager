# Case Lu par fichier

Status: ready-for-agent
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

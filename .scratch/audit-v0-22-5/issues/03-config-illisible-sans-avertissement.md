# Configuration repartie de zéro sans avertissement ni copie garantie

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : bug. Gravité : moyenne (perte de données, rare).

## Constat

Le ticket `code-review/01` a ajouté les nouveaux essais et la copie de secours. Il reste deux trous :

- `backup_unreadable` (`src-tauri/src/config.rs:580`) ignore l'échec de la copie. Un fichier verrouillé ne se copie pas non plus : le prochain enregistrement peut remplacer la vraie configuration sans copie.
- `config::load` (`config.rs:547`) renvoie une configuration vide sans que l'utilisateur le sache (aucun message vu).

## Ce qu'on veut

- Tant que le fichier existe, n'a pas pu être lu et n'a pas pu être copié, aucun enregistrement ne le remplace.
- Un message dit ce qui s'est passé et où est la copie, ou propose de réessayer s'il n'y en a pas.
- Tous les chemins d'enregistrement sont couverts, dont `scan` et la purge des archives. Les hooks lisent aussi la configuration : ils ne l'écrivent pas et n'affichent rien.

## Vérifications

- Tests Rust : copie impossible → enregistrement refusé, fichier intact ; copie réussie → enregistrement permis.
- Textes en français et en anglais (`npm run i18n:check`).

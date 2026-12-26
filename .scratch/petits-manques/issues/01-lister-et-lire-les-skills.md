# Écran Skills

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md), « Écran Skills »

## Ce qu'on veut

- Backend : la découverte de `commands_list.rs` (`discover`, `scan_skills_dir`, `scan_plugin`) sert aussi à cette liste. Chaque skill y gagne son chemin et, pour un plugin, le nom de celui-ci. Le menu `/` ne change pas.
- `discover` ne garde qu'une entrée par nom. L'écran montre aussi un skill masqué par un autre du même nom, avec la mention « masqué par… ».
- La lecture du contenu n'accepte que le chemin d'un skill trouvé par la découverte, jamais un chemin libre.
- Vue en onglet : sélecteur de projet, groupes par origine, recherche, détail avec le Markdown rendu comme dans une conversation.
- Boutons **Ouvrir le fichier** et **Ouvrir le dossier**.
- Accès par la barre latérale et la palette. Textes fr et en.

## Vérifications

- Tests Rust : chemin et origine de chaque skill (personnel, projet, plugin), doublon signalé, chemin hors liste refusé.
- Le menu `/` donne la même liste qu'avant.
- À la main : retrouver les skills de ce projet, et ouvrir un fichier dans l'éditeur.

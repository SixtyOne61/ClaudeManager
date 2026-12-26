# Conversations hors projet

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md), « Conversations hors projet »

## Ce qu'on veut

- Dossier `no-project` dans le dossier de données de l'app (`AppPaths`), créé au premier usage.
- Entrée fixe **Hors projet** en haut de la barre latérale, présente même sans conversation, avec ses compteurs d'état et son bouton **+**.
- Ce dossier n'apparaît jamais une seconde fois parmi les projets, ni dans « Nouveau projet ».
- Absents pour cette entrée : archiver ou déplacer le projet, option worktree, Chantier, `/pair-review` (message d'explication), proposition de vérifications.
- Palette : « Nouvelle conversation hors projet ».
- README (« Actions ») et textes fr et en.

## Vérifications

- Tests : l'entrée existe sans conversation, le dossier n'est pas listé comme projet, une conversation archivée puis restaurée y revient.
- À la main : la confiance n'est demandée qu'à la première conversation.

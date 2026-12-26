# Photo de tour en git

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md), « Fenêtre »

Décision : [ADR 0015](../../../docs/adr/0015-photo-du-contenu-a-chaque-tour.md)

## Ce qu'on veut

- Au début et à la fin de chaque tour, le hook enregistre `HEAD` et le contenu des fichiers modifiés ou non suivis (non ignorés).
- Partir de `checks/turn.rs` (`opens_turn`, `snapshot`) : une seule photo, lue par les vérifications et par les Changements. Le comportement des vérifications ne change pas.
- La photo est prise dans tous les projets git, vérifications actives ou non, y compris pour les conversations de la file du Chantier. Jamais pour un reviewer.
- Contenus stockés dans le dossier de l'app, par conversation, une seule fois par contenu. Binaire ou plus de 5 Mo : date et taille seulement.
- Un tour interrompu ou arrêté par une erreur a aussi sa photo de fin. À défaut, le début du tour suivant en tient lieu.
- Photos supprimées quand la conversation est archivée ou mise à la Corbeille.
- Un hook trop lent ou en erreur ne bloque jamais Claude Code : le tour n'a alors pas de photo.

## Vérifications

- Tests Rust : fichier propre, déjà modifié, non suivi, supprimé, commité pendant le tour ; contenu inchangé stocké une fois ; reviewer exclu ; purge.
- Les tests des vérifications passent sans modification de leurs attentes.
- Mesurer la durée du hook sur le plus gros dépôt git disponible, et la noter en commentaire.

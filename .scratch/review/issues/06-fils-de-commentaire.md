# Fils de commentaire dans la fenêtre de diff

Status: ready-for-agent
Blocked by: 04, 05

## Ce qu'on veut

Commenter une ligne déclenche immédiatement un échange avec l'auteur, affiché sur place (spec, « Fils de commentaire »).

## Comportement attendu

- **Un seul modèle de fil**, ouvert par le reviewer (`rN`) ou par l'utilisateur (`cN`), ancré sur un fichier et une plage de lignes ou sur le fichier entier.
- **Couleur et étiquette par émetteur** : reviewer IA, auteur IA ou humain.
- **Échange** : le commentaire part chez l'auteur sous la forme `[Review #cN] <fichier>:<lignes> — <texte>`, et la réponse de l'auteur s'affiche dans le fil. On peut répondre dans le fil.
- **File d'attente** côté auteur, un message par tour, avec les états « en attente » et « l'auteur répond… ». La saisie directe dans la conversation de l'auteur passe aussi par la file.
- **Ancrage** : le fil suit son contenu. S'il ne le retrouve plus, il est marqué **obsolète** et reste rattaché au fichier.
- **Résolution** par l'utilisateur seulement. L'auteur et le reviewer peuvent la proposer. Les fils résolus sont repliés.
- **Option « Repasser par le reviewer »**.
- Tout l'état est enregistré dans `reviews/<conversation>.json`.

## Vérifications

- Tests de l'algorithme de ré-ancrage (lignes décalées, contenu modifié, fichier supprimé).
- Tests de la file d'attente.

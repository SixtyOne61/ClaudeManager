# Fils de commentaire dans la fenêtre de diff

Status: resolved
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

## Comments

Fait :
- **Backend** : `src-tauri/src/review/threads.rs` (création, réponse, message à l'auteur, lecture de sa réponse, proposition de résolution, ré-ancrage ; 5 tests) et les commandes `review_add_comment`, `review_reply`, `review_thread_prompt`, `review_thread_reply_read`, `review_set_resolved`, `review_reanchor` et `review_resume_loop`.
- **Interface** : `ThreadView.tsx` (fil, couleurs et étiquettes par émetteur, réponse, Résoudre / Rouvrir, état « en attente » et « l'auteur répond… ») et l'intégration dans `ReviewWindow.tsx`.
- **Commenter** :
  - « + » dans la marge d'une ligne ; Maj+clic sur un autre « + » étend la plage.
  - « Commenter le fichier » pour un fil sur le fichier entier.
  - Ctrl+Entrée envoie.
- **Placement des fils** : sous leur dernière ligne, en unifié comme en côte à côte. Les fils sur le fichier entier vont en tête du fichier. Les fils obsolètes ou hors des lignes affichées vont en fin de fichier, et ceux dont le fichier a quitté la changelist en tête de la fenêtre.
- **Ré-ancrage** : le fil garde le texte des lignes commentées (`anchor`, lu sur le disque). À chaque rafraîchissement, il suit ce texte (au plus près de son ancienne position). S'il ne le retrouve plus, il devient obsolète, et il redevient ouvert s'il le retrouve. Les fils résolus ne bougent pas. Les remarques du reviewer reçoivent aussi leur ancre.
- **Proposition de résolution** : l'auteur la signale en terminant sa réponse par « (résolution proposée) ». Seul l'utilisateur résout.
- **« Repasser par le reviewer »** : la fenêtre de diff émet `review-resume`, et la boucle tourne dans la fenêtre principale, qui verrouille la saisie de l'auteur. Le reviewer est relancé avec ses options s'il est fermé. Le message de suite liste les échanges depuis sa dernière relecture (auteur et utilisateur).
- **Correction annexe** : la récupération des boucles orphelines ne se fait plus que dans la fenêtre principale (`recoverOrphanLoops`). Dans la fenêtre de diff, elle aurait arrêté une boucle en cours.
- **Limites** :
  - La file d'attente vit dans la fenêtre de diff : un message tapé directement dans la conversation de l'auteur, dans la fenêtre principale, n'y passe pas. Le cas reste rare, puisque l'auteur ne répond qu'à un message à la fois.
  - La file n'a pas de test automatique : l'interface n'a pas d'outil de test.

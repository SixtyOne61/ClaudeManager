# La commande `/pair-review` autorise l'app à taper seule dans deux conversations, le temps d'une boucle bornée

L'ADR 0002 pose que l'app ne tape dans un terminal intégré qu'après un clic de l'utilisateur. La review demande un relais : la conversation du **reviewer** produit des remarques, l'app les tape chez l'**auteur**, attend sa réponse et ses corrections, puis renvoie le nouveau diff au reviewer, et ainsi de suite jusqu'à l'approbation. Exiger un clic à chaque aller-retour enlèverait tout l'intérêt de la boucle.

On décide donc que **taper `/pair-review` vaut consentement pour toute la boucle**, à quatre conditions :

- **Elle est bornée.** Elle compte au plus N itérations (3 par défaut, réglable). Au-delà, la fenêtre de diff s'ouvre avec les remarques non résolues.
- **Elle est visible.** La conversation du reviewer apparaît comme enfant de celle de l'auteur, et les messages tapés par l'app sont marqués `[Review]`.
- **Elle est interruptible.** Pendant la boucle, la saisie de l'auteur est verrouillée et propose « Interrompre », qui arrête aussitôt la boucle et le tour lancé par l'app (Échap). Attendre la fin du tour, comme au début, bloquait la review quand cette fin ne venait jamais (message non parti, permission en attente).
- **Elle ne touche jamais aux permissions.** Si une conversation demande une permission (état *action requise*), la boucle se met en pause et l'utilisateur prend la main.

Dans la fenêtre de diff, chaque commentaire de l'utilisateur est un clic explicite. L'app tape ensuite chez l'auteur, au fil d'une file d'attente, ce qui reste dans l'esprit de l'ADR 0002.

**Démarrer une file du Chantier** avec l'option « Review avant le commit » vaut le même consentement, pour chaque ticket réussi de la file (ADR 0009). Cette review-là tourne en arrière-plan : l'onglet du reviewer ne prend pas le focus, elle relit le travail du ticket seul, et elle finit **sans fenêtre de diff ni Approuver**. Approuvée, la file commit sans push ; sinon la file se met en pause. Les quatre conditions ci-dessus s'appliquent toujours.

## Options écartées

- **Un clic par aller-retour** : c'est le plus fidèle à l'ADR 0002, mais la boucle devient un formulaire à valider sans cesse.
- **Laisser les deux agents se parler eux-mêmes (`SendMessage`)** : l'échange ne serait ni structuré, ni borné, ni facile à afficher par fil, et l'app ne pourrait pas lire le verdict de façon fiable.

## Conséquences

- La conversation de l'auteur contient les messages `[Review #…]` et ses réponses. On les revoit si on la reprend.
- La règle « l'app ne tape qu'après un clic » devient « après une action explicite de l'utilisateur, dont la portée est bornée ».

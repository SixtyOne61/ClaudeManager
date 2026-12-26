# Une tâche planifiée activée se lance seule, et n'agit que dans trois cas

L'ADR 0002 pose que l'app n'agit que sur un clic, et l'ADR 0009 y fait une exception pour la file de tickets, démarrée à la main. Les tâches planifiées (voir `.scratch/taches-planifiees/spec.md`) vont plus loin : elles partent à l'heure prévue, parfois au lancement de l'app, sans que l'utilisateur soit là. **Activer** une tâche vaut donc accord pour toutes ses exécutions, jusqu'à sa désactivation, mais seulement pour trois actions :

- lancer une conversation avec la consigne, l'action et le mode de permission choisis dans la tâche ;
- commiter le travail d'une exécution sur une branche dédiée, dans un worktree, sans push (ADR 0005) ;
- relancer la conversation de l'exécution quand la limite d'utilisation est remise à zéro, avec un message fixe.

Tout le reste suit les ADR 0002 et 0008. L'app ne répond jamais à une permission ni à une question : l'exécution attend, et l'utilisateur est prévenu. Elle ne pousse, ne fusionne et ne soumet rien. Chaque exécution rend un compte rendu, que l'utilisateur lit et dont il peut discuter dans la conversation qui a fait le travail.

Le mode de permission est choisi par l'utilisateur, tâche par tâche (`auto` est proposé). L'ADR 0009 avait écarté le mode auto pour la file, parce que l'app l'aurait imposé ; ici, c'est un choix explicite, visible dans la tâche.

## Options écartées

- **Signaler la tâche et attendre un clic** : conforme à l'ADR 0002, mais rien ne tournerait en l'absence de l'utilisateur, ce qui est le but.
- **Tout autoriser d'office** (`bypassPermissions` pour toutes les tâches) : rien ne bloquerait, mais une suppression erronée hors de git serait irréversible. Reste possible tâche par tâche, avec un avertissement.
- **Commiter sur la branche en cours** : le travail de la tâche se mélangerait à celui de l'utilisateur.
- **Garder l'app en arrière-plan pour tenir les horaires** : beaucoup plus lourd. Une échéance manquée est rattrapée une seule fois, à la prochaine ouverture.

## Conséquences

- La lecture seule d'un rapport et la mise à la Corbeille d'un nettoyage reposent en partie sur une consigne donnée à Claude, pas sur un verrou : le shell reste disponible. L'app compare l'état git avant et après et signale les écarts, mais elle ne voit pas une suppression définitive de fichiers ignorés par git, ni hors du projet.
- Une exécution peut attendre des heures une réponse, et retient les suivantes : il n'y en a qu'une à la fois.
- Une tâche consomme des jetons en l'absence de l'utilisateur, y compris au lancement de l'app en cas de rattrapage.
- Une branche non traitée fait sauter l'exécution suivante de la même tâche sur ce projet.

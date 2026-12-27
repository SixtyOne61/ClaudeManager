# Une fois activée, la correction automatique envoie seule les erreurs à Claude, un nombre limité de fois

L'ADR 0013 lance les vérifications à la fin des tours, mais s'arrête à l'échec : ses erreurs ne partent à Claude que sur un clic, parce qu'une boucle « peut coûter cher sans que l'utilisateur l'ait voulue ». L'utilisateur doit donc être là pour cliquer à chaque tour en échec, avant de relire un code qui passe les tests.

**Activer la correction automatique d'un projet** (voir [la spec](../../.scratch/correction-automatique/spec.md)) vaut donc accord pour une seule action, jusqu'à sa désactivation : envoyer à Claude, dans la conversation concernée, les erreurs des vérifications de fin de tour. C'est une exception à l'ADR 0002, aux conditions déjà posées pour la review (ADR 0004) :

- **Elle est choisie.** Coupée par défaut, réglée projet par projet.
- **Elle est bornée.** 2 envois au plus par défaut, réglable de 1 à 5. Le compte ne repart à zéro que sur un message ou un envoi manuel de l'utilisateur.
- **Elle est visible.** Le bandeau de la conversation dit où en est la correction, puis pourquoi elle s'est arrêtée.
- **Elle est interruptible.** « Interrompre », Échap ou un message de l'utilisateur l'arrête.
- **Dans le doute, l'app n'envoie rien.** Une saisie en cours, une autre conversation qui travaille dans le même dossier ou une vérification arrêtée après 10 minutes, par exemple : le bandeau d'échec et son bouton restent, sans envoi différé.

L'app ne fait rien d'autre seule. Elle ne répond jamais à une permission ni à une question (ADR 0008) : la correction attend l'utilisateur. Elle ne lance que les commandes déjà validées (ADR 0013), et ne commite ni ne pousse rien. Rien ne reprend seul après la fermeture de l'onglet ou de l'app.

Les exécutions de tâches planifiées (ADR 0016) sont exclues : leur compte rendu est lu et leur travail commité peu après la fin du tour, et un envoi rouvrirait une exécution déjà conclue. La file du Chantier, les reviewers et les boucles de review n'ont pas de vérification de fin de tour : rien ne change pour eux.

## Options écartées

- **Un hook `Stop` qui renvoie l'erreur à Claude** : la correction serait invisible dans l'app, et sa borne serait hors de l'app, qui ne pourrait ni l'afficher ni l'arrêter.
- **L'activer par défaut** : des jetons seraient dépensés sans que l'utilisateur l'ait choisi.
- **Reprendre après la limite d'utilisation**, comme la file (ADR 0009) : l'utilisateur est en général devant sa conversation, et une reprise des heures plus tard le surprendrait. La conversation passe en *action requise*, comme sans correction.
- **Un budget en jetons** : plus difficile à régler et à comprendre qu'un nombre d'envois, qui suffit comme borne.

## Conséquences

- Des jetons sont dépensés sans clic, y compris dans un onglet en arrière-plan. Le nombre d'envois est limité, pas le coût de chacun : un tour de correction peut être long.
- Une erreur étrangère au tour (test déjà cassé, modification de l'utilisateur) coûte un envoi. Le message demande à Claude de l'expliquer sans rien modifier, et un tour sans fichier modifié arrête la boucle. S'il modifie quand même un fichier, elle continue jusqu'à sa borne.
- La consigne de ne pas désactiver, supprimer ni affaiblir un test n'est pas un verrou : Claude peut l'ignorer, et les vérifications passeraient. La relecture des *Changements* reste nécessaire.

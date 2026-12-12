# Une fois démarrée, la file de tickets agit sans clic, dans quatre cas seulement

L'ADR 0002 pose que l'app ne tape dans un terminal qu'après un clic de l'utilisateur. La file de tickets du Chantier (voir `.scratch/file-chantier/spec.md`) doit pourtant tourner sans surveillance, par exemple la nuit. Le clic sur **Démarrer** vaut donc accord pour toute la file, mais seulement pour quatre actions :

- lancer le ticket suivant (nouvelle conversation, premier message tiré du modèle) ;
- commiter le travail d'un ticket réussi, sans push (ADR 0005) ;
- relancer la conversation du ticket en cours quand la limite d'utilisation est remise à zéro, avec un message fixe ;
- si l'option **Review avant le commit** est choisie, faire relire chaque ticket réussi par un reviewer, avant le commit : la boucle de l'ADR 0004 tourne en arrière-plan, sans fenêtre de diff ni Approuver, et rien n'est poussé ni soumis. La reprise après la limite s'applique aussi à cette boucle : seule la conversation arrêtée (reviewer ou auteur) est relancée. Une review non approuvée met la file en pause, sans commit.

Tout le reste suit l'ADR 0002. L'app ne répond jamais à une permission ni à une question : la file se met en pause. Elle ne coupe jamais l'agent : Pause et Arrêter attendent la fin du ticket. Elle ne repart jamais seule au lancement de l'app.

## Options écartées

- **Lancer les conversations de la file en mode de permission auto** pour ne jamais bloquer : l'app déciderait à la place de l'utilisateur de ce que l'agent peut faire sans demander.
- **Laisser l'agent commiter sur consigne** : moins sûr et plus coûteux (ADR 0005), et la file ne pourrait pas garantir un commit par ticket.
- **Continuer après un échec** : les tickets d'un lot dépendent souvent les uns des autres. La file s'arrête et prévient.
- **Une commande libre en fin de ticket** (n'importe quel texte tapé dans la conversation) : l'app ne saurait pas reconnaître la fin de l'étape ni son issue. Seule la review, dont l'app pilote la boucle, est proposée.
- **Attendre Approuver après la review** : la file ne tournerait plus sans surveillance, et Approuver pousse.

## Conséquences

- Une file peut rester en pause des heures sur une permission : la notification système est le seul moyen d'en être prévenu.
- La reprise après la limite dépend du menu que Claude Code affiche à ce moment. Il est reconnu à l'écran, comme pour la carte du menu de la limite. S'il n'est pas reconnu, la file se met en pause au lieu de taper à l'aveugle.

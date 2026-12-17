# L'app écrit la convention des tickets dans le projet, sur action explicite

Le Chantier lit l'en-tête des tickets (`Status:`, `Blocked by:`) pour afficher l'avancement et faire tourner la file (ADR 0009). Mais ce sont les projets qui fixent leur format de ticket, en général dans `docs/agents/issue-tracker.md`, que lisent les skills qui créent les tickets. Ce fichier dit seulement « une ligne `Status:` près du haut ». Claude a donc écrit `Status: done · Depends on: nothing · Spec: ../spec.md` sur une seule ligne. L'app n'a jamais vu ce ticket comme fini, et la file s'est arrêtée alors que le travail était fait.

On décide que **Claude Manager impose sa convention d'en-tête**. L'app l'écrit dans le projet **seulement sur une action explicite** : le bouton « Installer la convention » de la vue Chantier. Ce bouton est proposé tant que la convention manque ou n'est pas à jour. Conditions :

- **Un bloc balisé, et rien d'autre.** Le texte est encadré par `<!-- claude-manager:chantier:vN -->` et `<!-- /claude-manager:chantier -->`. L'app n'écrit qu'entre ces balises : le reste du fichier n'est pas touché, et ses fins de ligne sont gardées. Le numéro `vN` dit si le bloc est à jour.
- **Là où les agents le liront.** Le bloc va dans `docs/agents/issue-tracker.md` s'il existe, sinon dans `CLAUDE.md`, créé au besoin.
- **Gestion de versions respectée, comme l'ADR 0010.** En p4, l'app ouvre le fichier (`p4 edit`, ou `p4 add` s'il est nouveau) dans la changelist par défaut. En git, elle écrit seulement : l'utilisateur commit.
- **Nulle part ailleurs.** L'app n'écrit toujours pas dans `.scratch` : ce sont les agents qui changent les statuts.

En complément, l'app **lit avec tolérance** et **signale ce qu'elle ne comprend pas**. Plusieurs champs peuvent partager une ligne s'ils sont séparés par `·`, et `Depends on:` vaut `Blocked by:`. Un statut inconnu est signalé dans la vue. En fin de tour, il arrête la file avec la raison « statut illisible », et non plus « pas passé à done ».

## Options écartées

- **Une table de statuts par projet dans les réglages de l'app** (chaque projet garde son vocabulaire) : l'app devrait deviner ce qui veut dire « fini », et les agents ne verraient jamais cette table.
- **Écrire la convention seule, à l'ajout du projet ou à l'activation du module** : le module vaut pour tous les projets, et un projet n'est qu'un dossier. Écrire sans clic dans des dépôts partagés (Perforce) ouvrirait des fichiers à l'insu de l'utilisateur.
- **Seulement un parseur plus tolérant** : il suit les formats déjà vus, mais le prochain format inventé bloquerait encore la file.
- **Mettre la convention dans le message de lancement du ticket** : il ne sert qu'aux tickets lancés par l'app, pas à ceux qui créent les tickets (`/to-issues`, wayfinding). Le message de lancement rappelle quand même que la ligne `Status:` ne contient que la valeur.

## Conséquences

- La convention de Claude Manager vit dans le dépôt de chaque projet. Elle est partagée avec l'équipe, et sert aussi hors de l'app.
- Changer la convention demande d'augmenter `vN`. Les projets voient alors « Mettre à jour la convention ».
- Un projet qui retire le bloc à la main reverra le bandeau. L'app ne le réécrit jamais toute seule.

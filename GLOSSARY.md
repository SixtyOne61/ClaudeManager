# Claude Manager

Client de bureau pour Claude Code qui remplace Claude Desktop, avec en plus une organisation des projets et des conversations propre à l'utilisateur.

## Organisation

**Projet** :
Un dossier sur le disque dans lequel on travaille avec l'agent. Les conversations d'un worktree de ce dossier appartiennent au même projet.
_Éviter_ : dépôt, workspace, dossier projet

**Hors projet** :
L'entrée fixe de la barre latérale (anglais : *No project*) qui reçoit les conversations sans rapport avec un projet. Elles tournent toutes dans un même dossier géré par l'app. Elle ne se déplace pas, ne s'archive pas et ne se supprime pas.
_Éviter_ : général (le nom de la section par défaut), sans projet, chat libre

**Catégorie** :
Un regroupement de projets choisi par l'utilisateur, propre à Claude Manager.
_Éviter_ : groupe, dossier

**Section** :
Un regroupement de conversations à l'intérieur d'un projet, choisi par l'utilisateur et propre à Claude Manager. Une section peut en contenir d'autres (**sous-sections**), sans limite de profondeur ; une conversation reste rangée dans une seule section.
_Éviter_ : sous-catégorie, dossier, groupe

**Couleur** :
Une teinte choisie par l'utilisateur pour repérer une catégorie, un projet ou une conversation.

## Conversations

**Conversation** :
Un échange avec l'agent dans un projet, repéré par son identifiant, et repris tel quel dans Claude Manager, Claude Desktop ou le terminal.
_Éviter_ : session, chat, discussion

**État** :
Où en est une conversation : *en cours* (l'agent travaille), *action requise* (une permission ou une question attend l'utilisateur), *à toi* (l'agent a fini son tour et attend le prochain message), ou *fermée* (aucun terminal intégré ouvert). Affiché par une pastille d'activité colorée.
_Éviter_ : statut, status, terminée, attend ta réponse

**Terminal intégré** :
Le terminal affiché dans Claude Manager où tourne la conversation, avec Claude Code tel qu'Anthropic le fournit.
_Éviter_ : console, shell, chat

**Veille** :
Onglet resté en arrière-plan alors que l'agent attendait le prochain message : Claude Code y est arrêté pour libérer la mémoire, puis relancé quand on revient sur l'onglet. Marqué d'une lune à la place de la pastille d'activité. Jamais pour un membre d'un hub actif, ni pendant un hand off ou une review, ni pendant l'exécution d'une tâche planifiée, ni pendant les vérifications de fin de tour ou une correction automatique, ni quand l'agent attend une tâche qu'il a lancée en arrière-plan (sablier sur l'onglet). Au démarrage de l'app, tous les onglets rouverts sont en veille, sauf celui affiché, même s'ils appartiennent à un hub actif ou sont gardés éveillés.
_Éviter_ : suspendu, hibernation, endormi

**Worktree** :
Une copie de travail séparée d'un projet, dans laquelle une conversation peut tourner sans toucher au dossier principal.

**Suggestion** :
Une bonne pratique que l'app propose quand elle repère une situation (contexte trop rempli, troisième conversation dans le même dossier…). Affichée par une icône 💡 et un bandeau avec un bouton d'action et un bouton « Ignorer ». L'app n'agit jamais d'elle-même : c'est l'utilisateur qui clique.
_Éviter_ : alerte, avertissement, notification, conseil

**Notification système** :
Une notification Windows / macOS envoyée quand une conversation dont le terminal intégré tourne passe à l'état *à toi* (fin de tour) ou *action requise* alors que l'utilisateur ne la regarde pas (autre onglet affiché, ou app sans le focus). Une seule par conversation et par changement d'état, aucune pour les tours tapés par l'app elle-même (sauf *action requise*). Si la *correction automatique* est active, celle de fin de tour attend les vérifications puis la correction, et dit l'issue. Désactivable dans les réglages (onglet *Affichage*). Elle ne fait que prévenir : contrairement à une *Suggestion*, elle ne propose aucune action.
_Éviter_ : alerte, toast, suggestion, notification (seul, ambigu avec les notifications des hooks de Claude Code)

**Carte de permission** :
Une demande de permission de Claude Code affichée dans la conversation, à la place de la zone de saisie : ce qui est demandé (commande, fichier et différence de code, URL, outil MCP…) et les options telles que Claude Code les affiche dans le terminal intégré. Seul un clic de l'utilisateur répond (l'app envoie au terminal les mêmes touches qu'au clavier) ; « Ouvrir le terminal » reste toujours possible, et si la boîte n'est pas reconnue le terminal remonte. Désactivable dans les réglages (onglet *Affichage*). Voir ADR 0008.
_Éviter_ : popup, dialogue, bouton de permission, autorisation

**Carte de questions** :
Les questions `AskUserQuestion` de Claude Code affichées dans la conversation, à la place de la zone de saisie, en formulaire : une question par bloc, options à choix unique ou multiple, « Autre réponse » quand Claude Code la propose. « Envoyer les réponses » les saisit dans le terminal intégré comme au clavier, en relisant l'écran à chaque étape ; au moindre écart, le terminal remonte. Même réglage que la carte de permission. Voir ADR 0008.
_Éviter_ : sondage, questionnaire, formulaire MCP

**Hand off** :
Passer le relais d'une conversation dont le contexte est trop rempli à une nouvelle conversation du même projet, qui démarre avec un résumé de passation écrit par l'ancienne. L'ancienne devient la **parente** (archivée), la nouvelle sa **suite**, à la même place dans la barre latérale.
_Éviter_ : compactage, `/compact`, passation (pour le nom de l'action), relais

**Résumé de passation** :
Le texte que la parente rédige pour sa suite lors d'un hand off : objectif, état actuel, décisions, fichiers touchés, prochaines étapes. Réglage « Relire le résumé avant de créer la suite » (désactivé par défaut) : il s'affiche, modifiable, et la suite n'est créée qu'après validation ; jamais pour une conversation de la file du Chantier.
_Éviter_ : résumé (seul), handoff doc

**Terminer** :
Fermer une conversation en tapant `/kill-and-check-skill` dans sa zone de saisie (module Skills), ce qui lance l'analyse de fin de conversation. Refusé pendant un tour de l'agent. La croix de l'onglet la ferme sans analyse.
_Éviter_ : clôturer, finir, archiver, bouton Terminer (retiré)

**Analyse de fin de conversation** :
La dernière question que l'app pose à une conversation qu'on termine : peut-on tirer un skill de ce qui a été demandé ? La réponse est rattachée à une proposition de skill.
_Éviter_ : analyse de skill, détection

**Proposition de skill** :
Un groupe de demandes semblables repérées par les analyses de fin de conversation, avec ses occurrences (date, projet, résumé) et son statut (en attente, refusée, créée). Proposée à l'utilisateur quand elle revient assez souvent sur la période choisie.
_Éviter_ : candidat, suggestion de skill (une *Suggestion* est le 💡 d'une conversation)

**Futur prompt** :
Un prompt préparé à l'avance dans un projet, que l'utilisateur lance à la main plus tard (souvent quand les conversations en cours ont fini). Le lancer démarre une nouvelle conversation du projet avec ce prompt comme premier message, puis le retire de la liste. Il n'existe que dans son projet.
_Éviter_ : prompt en attente, ToDo, tâche, brouillon, file d'attente

**À lancer** :
La liste des futurs prompts d'un projet, affichée en haut de la vue projet.
_Éviter_ : todo list, file d'attente

## Modules

**Module** :
Une fonctionnalité de Claude Manager isolée dans son propre code, avec ses propres réglages, qu'on active ou désactive dans l'onglet Modules. Quand un module est désactivé, ses réglages disparaissent mais restent conservés. Modules actuels : **Review** (`/pair-review`, désactivé par défaut), **Skills** (`/kill-and-check-skill` et propositions de skills, activé par défaut), **Chantier** (avancement des tickets de `.scratch`, désactivé par défaut) et **Tâches planifiées** (travaux confiés à Claude à heure fixe, désactivé par défaut).
_Éviter_ : plugin, extension, add-on

## Chantier

**Chantier** :
Le module (anglais : *Board*) qui montre l'avancement du travail découpé sous `.scratch/` d'un projet, dans une vue en onglet, et lance un ticket en un clic. L'app lit et surveille les fichiers sans jamais les écrire : c'est Claude qui change les statuts.
_Éviter_ : avancement, roadmap, tableau de bord, kanban

**Lot** :
Un dossier `.scratch/<nom>/` vu par le Chantier : une **phase** si son nom commence par `phase-`, sinon une **feature**. Il a une spec et des tickets.
_Éviter_ : epic, milestone, jalon

**Ticket** :
Un fichier `.scratch/<lot>/issues/NN-<slug>.md`, avec sa ligne `Status:` et éventuellement `Blocked by:`. Rangé par le Chantier dans *À faire*, *En cours* ou *Fait*.
_Éviter_ : issue, tâche (une tâche est un élément de la liste de tâches d'une conversation), slice

**File** :
Une liste ordonnée de tickets d'un projet (anglais : *Queue*), préparée dans la vue Chantier, que l'app lance l'un après l'autre une fois démarrée : le suivant part quand la conversation du précédent l'a passé à `done`. Options : un commit par ticket, ignorer les tickets `ready-for-human`, reprendre après la limite d'utilisation, pas à pas (pause après chaque ticket réussi, « Reprendre » lance le suivant), review avant le commit (si le module Review est actif : chaque ticket réussi est relu en arrière-plan avant son commit, sans fenêtre de diff ni Approuver). Elle se met en pause sur une permission ou une question, et s'arrête sur un échec. Voir ADR 0009.
_Éviter_ : file d'attente, planification (voir *Tâche planifiée*), batch, pipeline, « À lancer » (la liste des futurs prompts)

## Tâches planifiées

**Tâche planifiée** :
Une consigne que l'app confie à Claude à intervalle régulier, sur un ou plusieurs projets (anglais : *Scheduled task*), par exemple retirer le code inutilisé ou résumer la semaine. Son **action** est *Rapport* (lecture seule), *Modifier le code* (dans un worktree, commité sur une branche dédiée, sans push) ou *Nettoyer sur place* (fichiers générés, caches et données de Claude Code vers la Corbeille, quand aucune conversation du projet n'est *en cours*). L'activer vaut accord pour ses exécutions ; l'app ne répond jamais à une permission à la place de l'utilisateur. À la création, un **modèle** (anglais : *Template*) peut préremplir le formulaire, sans cocher de projet. Voir `.scratch/taches-planifiees/spec.md` et ADR 0016.
_Éviter_ : tâche (seul : un élément de la liste de tâches d'une conversation), routine, cron, automatisation, futur prompt (lancé à la main, une seule fois)

**Exécution** :
Un passage d'une tâche planifiée (anglais : *Run*), sur un projet ou sur tous ses projets à la fois : une conversation lancée par l'app, qui finit par un compte rendu. Il n'y en a qu'une à la fois. App fermée à l'heure prévue, elle est **rattrapée** une seule fois à la prochaine ouverture.
_Éviter_ : job, lancement, occurrence, session

**Compte rendu** :
Le dernier message de Claude dans une exécution (anglais : *Report*), copié tel quel et complété par ce que l'app sait : durée, branche, commit, avertissements. Il se lit dans la vue Tâches planifiées, qui signale les non lus et garde les 200 derniers, et **Discuter** reprend la conversation qui a fait le travail.
_Éviter_ : rapport (seul : c'est l'action *Rapport*), résumé, résumé de passation, log

**Branche à traiter** :
La branche commitée par l'app après une exécution *Modifier le code*, tant que l'utilisateur n'a pas choisi **Branche traitée** (le worktree est retiré, la branche gardée) ou **Jeter** (les deux sont supprimés). D'ici là, son compte rendu ne se supprime pas et l'exécution suivante de la tâche sur ce projet est *sautée*. Sans aucun changement, il n'y a rien à traiter.
_Éviter_ : branche validée, branche approuvée (*Approuver* est l'action d'une review)

## Review

**Review** :
La relecture du travail d'une conversation avant de le pousser, lancée par `/pair-review`. D'abord une boucle automatique entre le reviewer et l'auteur, puis la relecture de l'utilisateur dans la fenêtre de diff, jusqu'à **Approuver**. Comme dans les *Changements*, les fichiers y sont rangés pour la lecture, certains *repliés d'office*, et l'utilisateur peut les marquer **lus** ; ces marques sont propres à la review, disparaissent avec elle, et n'empêchent pas d'approuver.
_Éviter_ : relecture de code, code review, revue

**Auteur** :
La conversation dont on relit le travail. C'est elle seule qui corrige.
_Éviter_ : développeur, agent principal, conversation d'origine

**Reviewer** :
La conversation lancée par `/pair-review` pour relire le travail de l'auteur, en lecture seule, avec le pitch du module et l'ajout du projet. Elle est rangée comme enfant de l'auteur.
_Éviter_ : relecteur, agent de review, critique

**Reviewer spécialisé** :
Un agent de Claude Code (`.claude/agents/<nom>.md` du projet, ou `~/.claude/agents/<nom>.md` personnel) choisi par `/pair-review <nom>` : son prompt, et son modèle s'il en déclare un, remplacent le pitch de base du reviewer. L'app impose toujours la lecture seule. On le crée et le modifie dans l'onglet Review des réglages. Voir ADR 0010.
_Éviter_ : profil de reviewer, persona, agent (seul)

**Fil de commentaire** :
Un échange ancré sur un fichier et des lignes du diff, ouvert par le reviewer ou par l'utilisateur dans une review, ou par l'utilisateur dans les *Changements* (les deux restent séparés). Chaque message porte la couleur de son émetteur (reviewer, auteur ou humain). Il est *ouvert*, *résolu* (seul l'utilisateur résout) ou *obsolète* (son code n'existe plus).
_Éviter_ : remarque (seul), thread, annotation

**Changelist de conversation** :
La changelist Perforce en attente que l'app crée pour une conversation, et dans laquelle elle ouvre d'elle-même chaque fichier que l'agent modifie. Elle n'est créée que lorsqu'un premier fichier doit y entrer. L'agent ne lance jamais de commande p4. Une conversation lancée pour un ticket du Chantier utilise à la place la *changelist de lot*.
_Éviter_ : CL par défaut, changelist (seul, quand on parle de celle-ci)

**Changelist de lot** :
La changelist Perforce `[Claude] <lot>` que partagent les conversations lancées pour les tickets d'un même lot, jusqu'à sa soumission. La review d'un ticket n'en montre que son travail, comparé à sa **photo de départ** (les fichiers déjà ouverts à son lancement). Voir ADR 0012.
_Éviter_ : changelist de ticket, changelist de file, changelist partagée

**Changelist cible** :
Ce que relit une review et ce que pousse **Approuver**. En p4, c'est une changelist en attente (par défaut, la changelist de conversation). En git, c'est tout le travail non poussé de la branche.
_Éviter_ : diff, modifications, scope

**Approuver** :
Valider une review dans la fenêtre de diff. L'app commit et push (git) ou soumet (p4) la changelist cible, sans passer par l'agent.
_Éviter_ : valider, merger, publier

## Changements

**Changements** :
Ce qu'une conversation a modifié (anglais : *Changes*), en entier ou pendant un seul tour, consultable à tout moment dans sa propre fenêtre, sans reviewer ni *Approuver*. On n'y pousse rien. En Perforce, toute la conversation seulement : les fichiers de ses outils d'édition et ceux de sa changelist. On peut y ouvrir des *fils de commentaire* et marquer un fichier **lu**, jusqu'à ce que son diff change. Le code vient avant les tests, puis la documentation et la configuration ; les fichiers de lock, le code généré et les changements de blancs seuls sont *repliés d'office*, avec la raison. Chaque bloc porte sa **raison** quand elle est connue : la demande de l'utilisateur et le dernier texte de l'agent avant la modification, retrouvés dans la conversation sans modèle. **Pourquoi ?** pose la question à la conversation, dans un *fil de commentaire*, sans modification de fichier.
_Éviter_ : review, diff (seul), modifications

**Photo de tour** :
Ce que l'app retient des fichiers d'un projet git au début et à la fin de chaque tour, pour calculer les Changements. À ne pas confondre avec la *photo de départ* d'un ticket Perforce. Voir ADR 0015.
_Éviter_ : instantané, snapshot, sauvegarde, checkpoint

**Origine incertaine** :
Dans les Changements, les fichiers modifiés que les outils d'édition de la conversation n'ont pas touchés : l'agent par le shell, une autre conversation du même dossier ou l'utilisateur.
_Éviter_ : fichiers externes, inconnus

## Vérifications

**Vérification** :
Une commande du projet (tests, build, contrôle) que l'app lance elle-même à la fin d'un tour qui a modifié un fichier correspondant à ses motifs. Elle est validée d'avance par l'utilisateur, **suspendue** (plus lancée) si le script qu'elle lance change ou si elle devient introuvable, et son échec n'est envoyé à Claude que sur un clic, ou par la *correction automatique* si elle est activée. La commande lancée avant une review est un réglage distinct.
_Éviter_ : check, contrôle, CI, test

**Correction automatique** :
L'envoi à Claude, par l'app elle-même, des erreurs des vérifications en échec à la fin d'un tour (anglais : *Auto-fix*), jusqu'à ce qu'elles réussissent ou que le nombre maximal d'envois soit atteint (2 par défaut, de 1 à 5). Coupée par défaut et réglée par projet : l'activer vaut accord pour ces envois. Le compte repart à zéro à chaque message de l'utilisateur, et « Interrompre » l'arrête. L'app ne répond jamais à une permission, et les *exécutions* de tâches planifiées sont exclues. Voir ADR 0017.
_Éviter_ : auto-correction, réparation, boucle de tests, relance, retry

**Écart** :
Une différence entre les vérifications validées d'un projet et ce qu'il contient : commande nouvelle, script modifié, commande disparue ou impossible à lancer. L'app le propose dans un bandeau 💡 sans jamais l'appliquer seule ; refusé, il ne revient que s'il change.
_Éviter_ : dérive, diff, mise à jour

## Téléphone

**Téléphone** :
Le module (anglais : *Phone*) qui permet de suivre, débloquer et lancer des conversations depuis un téléphone, par une webapp que Claude Manager sert lui-même à travers Tailscale. Le PC doit être allumé et la fenêtre de l'app ouverte, même réduite. Prévu, pas encore construit : voir `.scratch/telephone/spec.md` et ADR 0014.
_Éviter_ : Remote Control (la fonction de Claude Code), accès distant, mobile, application mobile

**Téléphone appairé** :
Un téléphone autorisé à utiliser la webapp, après avoir scanné le QR code affiché par le PC et été confirmé d'un clic au PC (**appairer**). Il le reste jusqu'à sa révocation depuis le PC, ou 30 jours sans utilisation.
_Éviter_ : appareil connecté, appareil de confiance, client, session

## Hubs

**Hub** :
Un regroupement de conversations, éventuellement de projets différents, qui travaillent ensemble et s'échangent des messages. Propre à Claude Manager. Une conversation reste rangée dans son projet ; le hub n'y fait que renvoyer.
_Éviter_ : équipe, groupe, espace, salon

**Coordinateur** :
La conversation d'un hub qui répartit le travail et reçoit les comptes rendus. Un hub en a au plus un.
_Éviter_ : chef, orchestrateur, leader

**Exécutant** :
Une conversation d'un hub qui réalise une tâche confiée par le coordinateur, en général dans un worktree, et lui rend compte. Dans un hub sans coordinateur, les membres sont de simples **pairs**.
_Éviter_ : worker, sous-agent, agent

**Message entre conversations** :
Un message qu'une conversation envoie à une autre par la messagerie de Claude Code (outil `SendMessage`). Il est reçu comme un message utilisateur balisé `<cross-session-message>`. L'app les lit et les affiche, elle ne les transporte pas.
_Éviter_ : message d'agent, ping, notification

**Nom de messagerie** :
Le nom par lequel Claude Code adresse une conversation en cours pour lui envoyer un message (par exemple `claudemanager-bf`). Il change à chaque lancement de Claude Code, contrairement à l'identifiant de la conversation.
_Éviter_ : adresse, pseudo, identifiant (qui désigne celui de la conversation)

# File de tickets du Chantier

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Chantier*, *Lot*, *Ticket*, *File*, *État*, *Veille*, *Notification système*). Décisions : [ADR 0005](../../docs/adr/0005-gestion-de-versions-dans-le-coeur.md) (c'est l'app qui commit), [ADR 0009](../../docs/adr/0009-file-de-tickets-sans-surveillance.md) (ce que l'app fait seule une fois la file démarrée), [ADR 0004](../../docs/adr/0004-boucle-de-review-automatique.md) (la boucle de review). Prolonge [la spec du Chantier](../chantier/spec.md).

## Objectif

Aujourd'hui on lance les tickets un par un, et il faut revenir à chaque fin de ticket pour lancer le suivant. On veut préparer une **file** de tickets dans la vue Chantier, la démarrer, et laisser l'app les enchaîner seule (par exemple la nuit) : un commit par ticket, les tickets `ready-for-human` laissés de côté, et une reprise automatique quand la limite d'utilisation est remise à zéro.

## Principes

- Partie du **module Chantier** (pas un nouveau module) : rien n'apparaît s'il est désactivé.
- **Une file par projet**, enregistrée dans `queues.json` du dossier de l'app, à part de `config.json` : elle change à chaque étape d'un ticket, et un enregistrement de la configuration fait depuis un état un peu ancien l'écraserait. Elle survit à un redémarrage de l'app, mais revient alors **en pause** : elle ne repart jamais seule au lancement de l'app.
- **Un ticket à la fois**, dans le dossier du projet (pas de parallélisme : les tickets d'un lot dépendent souvent les uns des autres, et le commit par ticket suppose un seul travail en cours).
- Chaque ticket est lancé **par le même chemin que le bouton Lancer** (`ticketPrompt` → `launchPendingPrompt`) : même modèle de premier message, nom de la conversation, rangement dans la section du lot, lien ticket ↔ conversation.
- **L'app n'écrit toujours pas dans `.scratch`** : c'est la conversation qui passe le ticket à `done`. L'app le constate.
- **Une fois la file démarrée**, l'app agit seule dans trois cas seulement : lancer le ticket suivant, commiter, relancer une conversation arrêtée par la limite d'utilisation (ADR 0009). Elle ne répond **jamais** à une permission ni à une question.

## Composer la file

- Un bloc **File** en haut de la vue Chantier, visible dès qu'elle contient un ticket.
- Ajouter :
  - clic sur le **rond** d'un ticket : l'ajoute à la file (rond plein) ; un second clic le retire tant qu'il n'est pas lancé ;
  - menu **▾** d'un ticket : « Ajouter à la file » ;
  - ligne d'un lot : « Mettre le lot en file » (tous ses tickets *À faire*, par numéro).
- Un ticket déjà dans la file, *Fait* ou `wontfix` n'est pas ajouté.
- Ordre : celui de l'ajout ; on peut monter / descendre un ticket et le retirer. « Vider la file » quand elle n'est pas en marche.
- Un ticket bloqué par un ticket qui n'est ni *Fait* ni placé avant lui dans la file affiche un avertissement (« Bloqué par 03, absent de la file »).

## Options de la file

Réglées dans le bloc File, retenues avec elle. Valeurs par défaut reprises des réglages du module (onglet Chantier).

| Option | Défaut | Effet |
|---|---|---|
| **Un commit par ticket** | oui | Après chaque ticket réussi, l'app commit tout le travail (git). Masquée hors git. |
| **Ignorer les tickets `ready-for-human`** | oui | Ils ne sont pas ajoutés par « Mettre le lot en file » ; un ticket qui le devient avant son tour est **sauté** (marqué « Ignoré »). |
| **Reprendre après la limite d'utilisation** | oui | Voir « Limite d'utilisation ». Sinon, la file se met en pause. |
| **Pas à pas** | non | Après chaque ticket réussi (commit et review compris), la file passe **En pause** (« pas à pas : le ticket 04 est fini »), avec notification système, au lieu de lancer le suivant. « Reprendre » lance le suivant. Pas de pause après le dernier ticket (la file se termine), ni sur un ticket sauté. Modifiable pendant que la file tourne. |
| **Review avant le commit** | Aucune | Voir « Review avant le commit ». Proposée seulement si le module Review est actif. |

## Déroulement

États de la file : **Prête** (pas démarrée), **En marche**, **En pause** (avec sa raison), **Attente de la limite** (avec l'heure de reprise), **Arrêtée** (avec sa raison), **Terminée**.

- **Démarrer** : lance le premier ticket en attente. Bouton **Pause** (termine le ticket en cours, ne lance pas le suivant) et **Arrêter** (même chose, la file passe *Arrêtée* ; le ticket en cours n'est pas interrompu : on ne coupe jamais l'agent). Tant que ce ticket tourne, **Annuler** retire la Pause ou l'Arrêter demandés : la file continuera après lui.
- Avant de lancer un ticket, l'app relit son statut :
  - *Fait* ou `wontfix` → marqué « Déjà fait », on passe au suivant ;
  - `ready-for-human` avec l'option active → « Ignoré », on passe au suivant ;
  - **bloqué** (un ticket qu'il cite n'est pas *Fait*) → la file s'**arrête** (« 05 bloqué par 03 »).
- **Fin d'un ticket** : la conversation passe à l'état *à toi*. L'app relit le ticket (après la mise à jour du fichier, avec un court délai de stabilisation) :
  - statut `done` / `resolved` → **réussi** : commit (si l'option est active), puis ticket suivant ;
  - autre statut → la file passe **En pause** (« 04 pas passé à done »), le ticket reste en cours. Un tour peut finir avant le ticket (Claude attend une tâche de fond qui le relancera) : dès que la conversation redevient *en cours*, la file repart et relit le ticket à la fin du tour suivant. « Reprendre » relit le ticket (fini à la main) ; fermer la conversation arrête la file, et « Reprendre » relance alors le ticket.
- **Permission, question ou erreur** (état *action requise*) : la file passe **En pause** (« 04 attend ta réponse »), et la notification système habituelle prévient. Elle repart d'elle-même dès que la conversation redevient *en cours* ; « Reprendre » ne lève pas cette pause.
- **Lancement** : comme « Lancer », l'onglet de la nouvelle conversation s'affiche ; pas de fenêtre de worktree.
- Conversation fermée ou passée à la corbeille pendant son ticket → la file s'arrête.
- La conversation d'un ticket en cours n'est **jamais mise en veille**.
- **Notification système** quand la file s'arrête, attend la limite ou se termine (même réglage que les autres notifications).
- **Terminée** : la file se vide d'elle-même (le bloc File disparaît).
- Pendant que la file est *En marche* ou *Attente de la limite*, l'app empêche l'ordinateur de se mettre en veille (l'écran peut s'éteindre).

## Un commit par ticket

- Commit par l'app (ADR 0005), **sans push** : `git add -A` puis `git commit`, dans le dossier du projet. Rien à commiter → pas de commit, on continue.
- Message : `<NN> <titre du ticket>`, puis une ligne vide et `Chantier : .scratch/<lot>/issues/<fichier>`.
- La consigne « Ne fais pas de commit : l'app s'en charge à la fin du ticket. » est ajoutée **après** le premier message tiré du modèle (elle ne fait pas partie du modèle modifiable).
- Échec du commit (hook refusé, HEAD détachée…) → la file s'arrête, l'erreur est affichée telle quelle.
- Le bloc File affiche le hash court du commit de chaque ticket réussi.
- Si une autre conversation du projet travaille dans le même dossier au démarrage, avertissement avant de démarrer (son travail se retrouverait dans les commits). Un worktree pour elle évite le mélange.

## Limite d'utilisation

- Détection : la conversation du ticket s'arrête sur l'erreur `rate_limit` (déjà reconnue, voir le menu de la limite en carte dans `TerminalView`).
- Option active : la file passe **Attente de la limite**. L'heure de reprise est la remise à zéro de la fenêtre pleine (`UsageLimits`, fenêtre de 5 h ou hebdomadaire), plus une marge d'une minute. Inconnue → nouvel essai toutes les 15 minutes.
- À l'heure dite, l'app ferme le menu de la limite s'il est encore ouvert, puis tape dans la conversation : « La limite d'utilisation est remise à zéro : reprends le ticket là où tu t'étais arrêté. » La file repasse *En marche*. Si la limite est encore atteinte, on recommence l'attente.
- Option inactive : la file passe **En pause** (« limite d'utilisation atteinte ») ; elle repart d'elle-même quand l'utilisateur relance la conversation.
- Menu non reconnu au moment de reprendre : la file passe **En pause**, rien n'est tapé.
- Seule la conversation du ticket en cours est relancée, jamais les autres conversations.

## Review avant le commit

Une relecture automatique de chaque ticket réussi par une conversation reviewer, sur le modèle de `/pair-review` (voir [la spec de la Review](../review/spec.md), ADR 0004), mais **en arrière-plan** : tant que le reviewer et l'auteur s'accordent, personne n'a rien à valider.

### L'option

- Menu **Review avant le commit** dans le bloc File : *Aucune*, *Reviewer de base*, puis un choix par reviewer spécialisé (agents du projet et personnels, comme dans l'onglet Review). Retenue avec la file ; défaut réglé dans l'onglet Chantier (*Aucune*). Le même reviewer vaut pour tous les tickets de la file.
- **Masquée et ignorée** si le module Review est désactivé (sa valeur reste conservée) ou si le projet n'a pas de gestion de versions.
- En git, **grisée** tant que « Un commit par ticket » est décoché (« nécessite un commit par ticket ») : sans commit entre deux tickets, on ne sait pas isoler le travail d'un ticket.

### Déroulement

- Le ticket passe à `done` → l'app lance la review, **avant** le commit. Un ticket qui n'est pas passé à `done` n'est jamais relu.
- **Ce que relit le reviewer** : le travail du ticket seul, c'est-à-dire les changements non commités (git), ou ce qui a changé dans la changelist du lot depuis le lancement du ticket (p4, [ADR 0012](../../docs/adr/0012-une-changelist-perforce-par-lot.md)). Jamais tout le travail non poussé de la branche, qui contiendrait les tickets précédents.
- Même boucle que `/pair-review` (passages, fils `[Review #…]`, réponse de l'auteur, nombre maximum d'itérations du module Review), mais :
  - l'onglet du reviewer ne prend pas le focus ; il reste rangé comme enfant de la conversation du ticket et les messages `[Review]` restent visibles chez l'auteur ;
  - **pas de fenêtre de diff, pas d'Approuver, rien n'est poussé ni soumis**. L'état de la review reste enregistré comme d'habitude.
- **Review approuvée** (`approved`, remarques non bloquantes comprises) → le reviewer est fermé ; la file commit (git) puis passe au ticket suivant. En p4, rien n'est soumis : elle passe au suivant.
- **Review non approuvée** (N itérations avec des points bloquants ouverts, ou « Interrompre ») → la file passe **En pause** (« 04 review non approuvée »), sans commit, avec notification système. Le reviewer reste ouvert. « Reprendre » commit le travail tel quel et continue.
- **Permission ou question** chez le reviewer ou l'auteur → **En pause** (« 04 review : attend ta réponse »), et la file repart d'elle-même quand la boucle reprend.
- **Limite d'utilisation** pendant la review, option « Reprendre après la limite d'utilisation » active → même attente que pour un ticket, puis l'app relance **seulement la conversation arrêtée** : au reviewer, elle renvoie la demande de relecture en cours ; chez l'auteur, elle tape le message fixe de reprise et la boucle attend sa réponse. Option inactive → **En pause**.
- **Reviewer spécialisé introuvable** (agent supprimé) : vérifié à **Démarrer** (la file refuse de démarrer) et avant chaque review (la file s'**arrête** : « reviewer security introuvable »). Jamais de repli silencieux sur le reviewer de base.
- Pendant la review, la ligne du ticket affiche « Review 2/3 » (itération / maximum), puis le hash du commit.
- Message de commit : une ligne de plus, `Review : approuvée (<reviewer>, <n> itérations)` ou `Review : non approuvée, reprise à la main`.

## Tickets

| # | Ticket | Bloqué par |
|---|---|---|
| 01 | Modèle de la file et transitions (pur, testé) | none |
| 02 | Bloc File dans la vue Chantier : composer, options, persistance | 01 |
| 03 | Enchaîner les tickets : lancement, fin, pause, arrêt, notifications | 02 |
| 04 | Un commit par ticket | 03 |
| 05 | Reprise après la limite d'utilisation et ordinateur éveillé | 03 |
| 06 | Review avant le commit : option, modèle de la file et transitions | 04 |
| 07 | Review de file en arrière-plan : cible du ticket seul, sans fenêtre de diff | 06 |
| 08 | Enchaîner la review : lancement, approuvée, conflit, pauses, commit | 07 |
| 09 | Reprise après la limite pendant la review | 08, 05 |

## Hors périmètre (pour plus tard)

- Démarrage à une heure donnée.
- Plusieurs tickets en parallèle, chacun dans son worktree.
- Faire tourner toute la file dans un worktree dédié.
- Push après chaque ticket ou en fin de file.
- Perforce : soumettre après chaque ticket. Les tickets d'un lot partagent une changelist (ADR 0012) ; rien n'est soumis.
- Continuer après un échec (sauter le ticket et ceux qu'il bloque).
- Soumettre en p4 après une review approuvée.
- Un reviewer différent par ticket, ou une commande quelconque (autre que la review) en fin de ticket.

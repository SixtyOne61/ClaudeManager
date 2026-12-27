# Correction automatique bornée

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Vérification*, *Conversation*, *État*, *Veille*, *Notification système*). Terme propre à cette feature : *Correction automatique*.

Décisions :

- [ADR 0017](../../docs/adr/0017-correction-automatique-bornee.md) : ce que l'app envoie seule une fois l'option activée.
- [ADR 0013](../../docs/adr/0013-verifications-de-fin-de-tour-lancees-par-l-app.md) : « aucun jeton sans clic ». L'ADR 0017 y ajoute une exception.
- [ADR 0004](../../docs/adr/0004-boucle-de-review-automatique.md) : modèle d'une boucle bornée, visible et interruptible. Repris.
- [ADR 0008](../../docs/adr/0008-permissions-en-cartes-dans-la-conversation.md) : l'app ne répond jamais à une permission. Respecté.

## Objectif

Quand une vérification de fin de tour échoue, l'app envoie elle-même les erreurs à Claude, un petit nombre de fois, puis rend la main. L'utilisateur relit alors du code qui passe déjà les tests, sans avoir à cliquer sur « Envoyer les erreurs à Claude » à chaque tour.

L'ADR 0013 avait écarté une boucle parce qu'elle « peut coûter cher sans que l'utilisateur l'ait voulue ». Ici, il la choisit projet par projet, et son nombre d'envois est limité.

## Principes

- **Coupée par défaut**, réglée par projet. L'activer vaut accord pour les envois de ce projet, jusqu'à sa désactivation.
- **Bornée** : 2 envois au plus par défaut, réglable de 1 à 5. Le compte repart à zéro à chaque message de l'utilisateur.
- **Visible et interruptible** : le bandeau dit où en est la correction, et « Interrompre » l'arrête.
- **Dans le doute, l'app n'envoie rien** : le bandeau d'échec et son bouton restent, comme aujourd'hui.
- Seule nouveauté : l'envoi du message. Les commandes lancées restent celles que l'utilisateur a validées.

## Déroulement

1. Claude finit un tour qui a modifié du code. L'app lance les vérifications, comme aujourd'hui.
2. Échec : si toutes les conditions ci-dessous sont remplies, l'app envoie les erreurs.
3. Claude corrige. À la fin de son tour, les vérifications en échec sont relancées, ainsi que celles dont un motif correspond (mécanisme `retry` existant).
4. On recommence jusqu'à une cause d'arrêt.

### Conditions d'envoi

- L'option est active pour le projet, et le nombre maximal d'envois n'est pas atteint.
- Au moins une vérification est en échec (`failed`), et aucune n'est arrêtée après 10 minutes (`timedOut`) : relancer une commande aussi longue se décide à la main.
- La conversation est *à toi* après une fin de tour normale, sans tâche de fond en cours, permission, question ni modification d'un message.
- La zone de saisie est vide : sinon, l'utilisateur est en train d'écrire la suite.
- Aucune autre conversation ouverte dans l'app ne travaille dans le même dossier : l'erreur pourrait venir d'elle.

Ces conditions sont lues une seule fois, à la fin des vérifications. Si l'une manque, il n'y a pas d'envoi différé : l'utilisateur garde le bouton.

### Causes d'arrêt

| Cause | Ce que voit l'utilisateur |
|---|---|
| Vérifications réussies | Bandeau de réussite, avec le nombre de corrections |
| Nombre maximal atteint | Bandeau d'échec, bouton d'envoi manuel |
| Claude n'a modifié aucun fichier | « Claude n'a rien modifié » : sa réponse dit pourquoi |
| Vérification impossible à lancer, ou suspendue | Bandeau « à corriger », ou écart proposé, comme aujourd'hui |
| Une condition d'envoi manque | Bandeau d'échec, bouton d'envoi manuel |
| « Interrompre », Échap ou message de l'utilisateur | La boucle s'arrête sans autre message |
| Limite d'utilisation ou erreur d'API | État *action requise*, comme aujourd'hui. Pas de reprise automatique |
| Onglet fermé, app fermée ou page rechargée | Rien ne reprend seul |

Une permission demandée pendant une correction ne l'arrête pas : la boucle attend la réponse de l'utilisateur.

Un envoi manuel après l'arrêt compte comme une action de l'utilisateur : le compte repart à zéro.

## Message envoyé

Celui d'aujourd'hui (`errorsToSend`, 8 000 caractères de sortie au plus), avec deux consignes en plus :

- ne pas désactiver, supprimer ni affaiblir un test pour le faire passer ;
- si l'erreur ne vient pas de son travail, ne rien modifier et l'expliquer. Aucun fichier modifié arrête alors la boucle : un test déjà cassé avant le tour coûte un envoi, pas tous.

Ces consignes sont utiles aussi à l'envoi manuel : un seul texte pour les deux.

## Conversations concernées

Toutes celles qui ont des vérifications de fin de tour, **sauf les exécutions de tâches planifiées**. Celles-ci ont bien des vérifications aujourd'hui, mais leur compte rendu est lu et leur travail commité peu après la fin du tour : un envoi rouvrirait une exécution déjà conclue.

La file du Chantier, les reviewers et les boucles de review n'ont pas de vérification de fin de tour (ADR 0013) : rien ne change pour eux.

## Tickets

| Ticket | Sujet |
|---|---|
| 01 | ADR et glossaire |
| 02 | Réglage par projet et règles de décision |
| 03 | Boucle de correction et bandeau |
| 04 | Notifications, veille et README |

## Hors périmètre

- File du Chantier et tâches planifiées.
- Reprise après la limite d'utilisation.
- Budget en jetons : le nombre d'envois sert de borne.
- Détection d'une erreur identique d'un essai à l'autre : les sorties contiennent des durées et des chemins variables, et la borne suffit.
- Statistiques sur les corrections.

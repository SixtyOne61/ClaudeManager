# ADR et glossaire

Status: done
Blocked by: none

Spec : [../spec.md](../spec.md), « Principes »

## Ce qu'on veut

- **ADR 0017** dans `docs/adr/` : activer la correction automatique d'un projet vaut accord pour envoyer à Claude les erreurs de ses vérifications, un nombre limité de fois. L'app ne fait rien d'autre seule, et ne répond jamais à une permission.
- L'ADR note les options écartées : hook `Stop` qui renvoie l'erreur (invisible, et borne hors de l'app), active par défaut, reprise après la limite d'utilisation, budget en jetons.
- Et ses conséquences : des jetons dépensés sans clic, une erreur étrangère au tour qui coûte un envoi, la consigne de ne pas affaiblir les tests qui n'est pas un verrou.
- **ADR 0013** : renvoi vers l'ADR 0017 à « Aucun jeton sans clic » et à l'option écartée du hook `Stop`. Le reste ne change pas.
- **GLOSSARY.md** : *Correction automatique* (anglais : *Auto-fix*), avec ses mots à éviter, et *Vérification*, dont la définition dit encore que l'échec « n'est envoyé à Claude que sur un clic ».

## Vérifications

- Aucune contradiction restante avec les ADR 0002, 0004, 0008 et 0013 ; liens valides, y compris celui de la spec vers l'ADR 0017.

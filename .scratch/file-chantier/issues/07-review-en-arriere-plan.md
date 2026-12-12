# Review de file en arrière-plan : cible du ticket seul, sans fenêtre de diff

Status: ready-for-agent
Blocked by: 06

Spec : [../spec.md](../spec.md), section « Review avant le commit » ; [spec de la Review](../../review/spec.md) ; ADR 0004.

## Ce qu'on veut

Pouvoir lancer, depuis le code (pas depuis `/pair-review` tapé), une review de la conversation d'un ticket avec un mode **file** :

- **Cible** : le travail du ticket seul. En git, les changements non commités du dossier du projet (pas tout le travail non poussé de la branche). En p4, la changelist de conversation du ticket.
- Reviewer de base ou spécialisé (même résolution que `/pair-review <nom>`, lecture seule imposée).
- L'onglet du reviewer est créé enfant de l'auteur mais **ne prend pas le focus**.
- Fin de boucle (approuvée, N itérations, interrompue) : **pas de fenêtre de diff**. L'état de la review reste enregistré (`reviews/<conversation>.json`) et la fenêtre reste ouvrable depuis la conversation.
- Approuvée → la conversation du reviewer est fermée. Sinon elle reste ouverte.
- La boucle expose son issue (approuvée / non approuvée / reviewer introuvable) et son itération courante, pour que la file les suive.
- Rien n'est poussé ni soumis : pas d'Approuver dans ce mode.

`/pair-review` tapé à la main ne change pas.

## Vérifications

- Test de la cible git : avec un commit précédent non poussé et des changements non commités, seuls ces derniers sont relus.
- Tests de `loop.ts` sur le mode file : pas d'ouverture de fenêtre, issue exposée, fermeture du reviewer sur approbation.
- À la main : review lancée en mode file, focus resté sur l'onglet courant.

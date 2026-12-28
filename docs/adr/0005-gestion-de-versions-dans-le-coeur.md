# La gestion de versions (git, Perforce) est faite par l'app, dans son cœur, et jamais par l'agent

Pousser un commit ou soumettre une changelist n'a aucune valeur ajoutée si c'est l'IA qui le fait : c'est lent, cela coûte des tokens et le résultat est moins sûr qu'un script. Pourtant, la review a besoin de savoir précisément ce qui sera poussé. L'app gère donc elle-même la gestion de versions.

- **Détection automatique par projet.**
  - On remonte les dossiers depuis le dossier du projet : la présence d'un `.git` donne git.
  - Sinon, si `p4 where <dossier>` réussit, c'est Perforce.
  - Sinon, il n'y a pas de gestion de versions.
  - Le résultat est mis en cache et peut être corrigé dans les réglages.
- **Changelist de conversation (p4).**
  - Au premier fichier qui doit y entrer, l'app crée une changelist en attente `[Claude] <titre>`. Un fichier hors du workspace ou déjà ouvert dans une autre changelist n'en crée pas : l'app simule d'abord l'ouverture (`p4 edit -n`, `p4 add -n`).
  - Le hook `PreToolUse` (Edit, Write, MultiEdit) que l'app injecte déjà par `--settings` lance `p4 edit -c <CL>`. Pour un fichier créé, c'est un `p4 add` en `PostToolUse`.
  - L'agent ne lance jamais de commande p4.
  - Les tickets d'un même lot du Chantier partagent une changelist (ADR 0012).
- **Ce qui est relu, c'est ce qui sera poussé.**
  - En git, c'est tout le travail non poussé de la branche : les modifications non commitées, les fichiers non suivis et non ignorés, et les commits en avance sur le distant.
  - En p4, c'est la changelist cible.
- **Commit, push et submit sont lancés par l'app.**
  - Il n'y a jamais de force-push, de rebase ou de merge automatique, et l'app ne saisit jamais de mot de passe.
  - Les erreurs sont affichées telles quelles.

Cette couche fait partie du **cœur**, et pas du module Review. Le `p4 edit` automatique est utile même sans review : sans lui, l'agent bute sur des fichiers en lecture seule.

## Options écartées

- **Relire les fichiers touchés par les appels d'outils de la conversation** : cela ne correspond pas à ce qui est poussé, car on rate les modifications manuelles et celles faites par Bash.
- **Laisser l'agent lancer `p4 edit` ou `git push`** : c'est plus lent et plus coûteux, ça se passe hors du contrôle de l'app, et c'est le contraire du but recherché.
- **Ajouter automatiquement à la changelist les fichiers repérés par `p4 reconcile`** : cela risque d'y mettre des fichiers sans rapport. L'app les montre, et c'est l'utilisateur qui les ajoute.

## Conséquences

- Les fichiers modifiés par Bash ou par un générateur n'entrent pas d'eux-mêmes dans la changelist. Ils apparaissent dans un encart « Hors changelist ». Si l'agent les a quand même ouverts lui-même par `p4 edit` dans sa propre changelist, `/pair-review` la retrouve par la sortie de ces commandes, et elle devient la changelist de conversation.
- En git, deux conversations qui travaillent dans le même dossier se retrouvent dans la même review. Un worktree par conversation évite ce mélange.

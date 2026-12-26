# L'app photographie le contenu des fichiers à chaque tour

Pour montrer les *Changements* d'une conversation ou d'un seul tour, il faut savoir ce que contenaient les fichiers avant. Le `.jsonl` ne suffit pas : l'agent modifie souvent les fichiers par le shell, ce qui n'y laisse aucune trace exploitable fichier par fichier.

En git, l'app prend donc une **photo de tour** au début et à la fin de chaque tour : le commit `HEAD`, et le contenu des fichiers déjà modifiés ou non suivis. Un fichier absent de la photo était identique à `HEAD`, son contenu se relit dans git. La photo de fin garde aussi les fichiers de celle de début encore présents, même commités ou ignorés pendant le tour. Cela étend la photo des vérifications (ADR 0013), qui ne gardait que la date et la taille, et seulement si elles étaient actives.

Les copies sont dans le dossier de l'app, jamais dans le dépôt. Un contenu inchangé d'une photo à l'autre n'est gardé qu'une fois.

En Perforce, pas de photo de l'arbre de travail : parcourir un projet Unreal à chaque tour serait trop lent. Les Changements se limitent aux fichiers modifiés par les outils d'édition et à ceux de la changelist de la conversation.

## Options écartées

- **Relire les appels d'outils du `.jsonl`** : on rate tout ce qui passe par le shell.
- **Créer des objets ou des références git (`stash create`, `write-tree`)** : cela écrit dans le dépôt de l'utilisateur.
- **Utiliser l'historique de fichiers de Claude Code (`~/.claude/file-history`)** : format interne, non documenté.
- **Comparer à la dernière version poussée, comme la Review** : on ne peut pas isoler une conversation ni un tour.

## Conséquences

- La photo ne dit pas **qui** a changé un fichier. Ceux que les outils d'édition de la conversation n'ont pas touchés sont affichés à part, « Origine incertaine », et jamais cachés. Un `git pull` pendant un tour y fait entrer tous ses fichiers.
- git est lancé deux fois par tour dans tous les projets git, même sans vérification active.
- Une copie d'un code non commité reste sur le disque, dans le dossier de l'app, tant que la conversation n'est ni archivée ni supprimée.
- Un fichier binaire, ou de plus de 5 Mo, n'est pas copié : on sait qu'il a changé, sans montrer son diff.
- Une conversation commencée avant cette version n'a de Changements qu'à partir de son premier tour photographié.
- Sans git ni Perforce, il n'y a pas de Changements.

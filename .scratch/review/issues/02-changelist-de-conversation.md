# Changelist de conversation (p4) : création et `p4 edit` automatique par hook

Status: ready-for-agent
Blocked by: 01

## Ce qu'on veut

L'agent ne touche jamais à p4 : les fichiers qu'il modifie s'ouvrent seuls dans la changelist de sa conversation (ADR 0005).

## Comportement attendu

- Les hooks injectés par `--settings` (`activity.rs`) transmettent `tool_input.file_path` à `claude-manager.exe hook`, sur les évènements suivants :
  - `PreToolUse` sur Edit, Write et MultiEdit : si le projet est en p4 et que le fichier est dans le dépôt, l'app crée au besoin la changelist `[Claude] <titre>` puis lance `p4 edit -c <CL>` ;
  - `PostToolUse` sur Write : `p4 add -c <CL>` si le fichier est nouveau.
- Le lien conversation → CL est stocké dans `Config.conversations` (`p4_changelist`).
- Une CL soumise ou supprimée est oubliée, et la modification suivante en crée une nouvelle.
- Un échec de p4 (session expirée…) ne bloque jamais l'outil. Il est remonté comme une Suggestion 💡 dans la conversation.
- Le hook doit rester rapide : on fait un seul appel p4 quand la CL existe déjà.

## Vérifications

- Tests du choix de l'action (edit, add ou rien) selon l'outil, l'existence du fichier et le gestionnaire de versions du projet.
- Test manuel sur un workspace p4 : fichier modifié, fichier créé, deux conversations dans deux CL distinctes.

# Changelist de conversation (p4) : création et `p4 edit` automatique par hook

Status: resolved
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

## Comments

Fait : `src-tauri/src/vcs/changelist.rs`. Le hook appelle `on_hook` après avoir écrit l'état de la conversation, et `p4.rs` gagne `create_changelist` et `open_file`. 6 tests, plus 1 pour la nouvelle règle de suggestion `p4`.

- **Stockage par conversation, et non dans `Config.conversations`.** L'état est dans `%APPDATA%\claude-manager\changelists\<id>.json` (gestionnaire de versions détecté une fois, changelist, dernière erreur). Le hook est un autre processus : s'il écrivait `config.json`, il entrerait en conflit avec l'app. Avec un fichier par conversation, deux hooks n'écrivent jamais le même fichier.
- **Coût du hook.** Seuls Edit, MultiEdit, Write et NotebookEdit déclenchent quelque chose. La détection du gestionnaire de versions se fait une seule fois par conversation et par dossier. Ensuite, chaque modification coûte un seul appel p4.
- **Création de la changelist.** La description est `[Claude] <début du premier message>`, lu dans le `.jsonl`. La section `Files:` du formulaire est retirée, pour ne pas y déplacer les fichiers de la changelist par défaut.
- **Changelist disparue.** Si elle a été soumise ou supprimée (message « unknown » ou « submitted »), une nouvelle est créée et l'ouverture du fichier est retentée une fois.
- **Messages qui ne sont pas des erreurs** : fichier hors du workspace, fichier déjà ouvert (on ne le déplace pas d'une autre changelist), fichier déjà suivi.
- **Erreurs** : toute autre erreur devient la suggestion 💡 « Erreur Perforce » (règle `p4`), qu'on peut masquer jusqu'à l'erreur suivante. Le dossier `changelists` est surveillé pour recalculer les suggestions.
- **Commande** : `vcs_conversation_changelist`.
- **Non fait : le test manuel en écriture sur un workspace p4** (création de changelist, `p4 edit`). Il touche le serveur partagé, donc il attend l'accord de l'utilisateur.

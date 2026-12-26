# Calculer les Changements en git

Status: done
Blocked by: 01

Spec : [../spec.md](../spec.md), « Fenêtre »

## Ce qu'on veut

- Une commande renvoie les fichiers changés d'une conversation, pour toute la conversation ou un tour, au format `FileDiff` déjà utilisé par la fenêtre de diff.
- Contenu d'avant : la copie de la photo, sinon le fichier dans le `HEAD` de la photo.
- Un fichier revenu à son contenu de départ n'est pas listé.
- Chaque fichier porte son origine : outils d'édition de la conversation (sous-agents compris) ou incertaine.
- Une autre commande liste les tours : début, fin, début de la demande, nombre de fichiers et de lignes.
- Options « blancs ignorés » et « fichier entier », comme `files_view`.

## Vérifications

- Tests Rust : modification par outil et par shell, fichier déjà modifié avant le tour, commit pendant le tour, deux tours sur le même fichier, retour au contenu de départ, worktree, commit de départ devenu introuvable (erreur claire).

## Comments

Code dans `src-tauri/src/changes.rs`. Pour le ticket 04 :

- `changes_files(sessionId, turn?, ignoreWs?, full?)` renvoie `{ root, files, gone }`. Chaque fichier est un `FileDiff` avec `origin` (`tools` ou `uncertain`). `root` est `null` si aucun tour n'est photographié.
- Conversation passée d'un dépôt à un worktree : `root` est le dernier dépôt, un fichier d'un autre dépôt a son chemin complet. `gone` liste les autres dépôts supprimés depuis, dont les changements sont inconnus : à afficher.
- `changes_turns(sessionId)` renvoie `{ id, startedAt, endedAt, prompt, stats: { files, added, removed }, error }`. `id` est la valeur à donner à `turn`. `stats` est `null` si les changements sont inconnus, et `error` dit pourquoi.
- `externalDiff` est toujours faux : l'ouverture avec l'outil externe reste à faire, sa version de base n'est pas celle de la review.
- Les fonctions correspondantes d'`api.ts` ne sont pas écrites.
- Un fichier dont seules les fins de ligne ont changé est listé avec un diff vide.

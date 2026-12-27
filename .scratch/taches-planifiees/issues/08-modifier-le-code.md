# Modifier le code dans un worktree

Status: done
Blocked by: 05

Spec : [../spec.md](../spec.md), « Modifier le code »

## Ce qu'on veut

- Exécution dans un nouveau worktree, avec la consigne de ne pas commiter.
- À la fin, commit par l'app (`vcs::git::commit`) sur la branche du worktree, sans push. Rien à commiter : pas de commit, et le CR le dit. Commit refusé : *Échouée*, erreur affichée telle quelle, travail conservé.
- CR avec la branche, sa base et le hash du commit.
- **Voir les changements** ouvre la fenêtre *Changements*.
- **Branche traitée** retire le worktree et garde la branche ; refusé s'il reste du travail non commité. **Jeter** supprime les deux, après confirmation.
- Branche précédente non traitée pour cette tâche et ce projet : exécution *Sautée*, avec la raison. Sans aucun changement, rien n'est à traiter.
- Un CR dont la branche n'est pas traitée ne peut être ni supprimé ni effacé par la limite de 200.

## À vérifier d'abord

- **Base du worktree** : `claude --worktree` peut partir de la branche distante par défaut au lieu du travail local. Si c'est le cas, l'app crée elle-même le worktree depuis le `HEAD` local.
- **Confiance du dossier** : Claude Code la demande-t-il à chaque nouveau worktree ? Si oui, l'exécution se bloque à chaque fois : remonter le problème à l'utilisateur, ne pas répondre à sa place.

## Vérifications

- Tests sur un dépôt temporaire : commit, rien à commiter, hook qui refuse, branche traitée, jetée, exécution sautée.
- À la main : « Retirer le code inutilisé » sur un petit projet ; le dossier principal n'a pas changé.

## Comments

- Fait. Worktree (création, commit, retrait) : `src-tauri/src/vcs/worktree.rs` ; exécution : `src/modules/scheduledTasks/runner.ts` ; règles (branche à traiter, limite de 200) : `runs.ts` ; consigne : `prompt.ts` ; boutons : `ReportsList.tsx`. Tests : `worktree.rs`, `scheduledTasksRunner.test.ts` (« modifier le code »), `scheduledTasks.test.ts`.
- **Base du worktree** : d'après la [documentation](https://code.claude.com/docs/en/worktrees), `claude --worktree` part de la branche distante par défaut (réglage `worktree.baseRef`). L'app crée donc elle-même le worktree depuis le `HEAD` local, dans `<projet>/.claude/worktrees/`, branche `worktree-<nom>`. Le travail local non commité n'y est pas.
- **Confiance du dossier** : pas redemandée. Essayé dans un terminal avec Claude Code 2.1.358 : un worktree créé par `git worktree add` dans un projet déjà approuvé démarre directement. Si le projet n'a jamais été approuvé, la question peut se poser au lancement.
- **`.git/info/exclude`** : si `.claude/worktrees/` n'est pas déjà ignoré, l'app l'y ajoute. Sans cela, le worktree apparaîtrait dans le dossier principal et un `git add -A` le prendrait. Aucun fichier suivi ne change.
- **Aucun changement** : le worktree reste pour « Discuter », puis il est retiré avec sa branche à l'exécution suivante de la tâche sur ce projet, ou à la suppression du compte rendu. Si du travail y a été ajouté entre-temps, la branche devient à traiter.
- **Exécution échouée** (commit refusé, arrêt, app fermée…) : son worktree est examiné. S'il contient du travail, la branche est à traiter comme les autres, depuis la ligne de l'échec.
- **« Branche traitée » et « Jeter »** sont refusés tant que la conversation est ouverte (Windows ne supprime pas un dossier utilisé). Une fois le worktree retiré, « Discuter » est désactivé.
- Claude a commité malgré la consigne : son commit compte. Il a changé de branche : *Échouée*, travail conservé.
- Les fichiers ignorés par git (`node_modules`…) ne sont pas dans le worktree : la consigne le dit à Claude. Un hook de commit qui en dépend peut donc refuser le commit.
- Essayé avec `claude -p` sur un petit dépôt, avec la consigne de l'app : code inutilisé retiré dans le worktree, aucun commit, dossier principal inchangé. Affichage des comptes rendus vérifié avec des données fictives.
- Reste à faire dans l'app avec le vrai Claude Code : une exécution complète de « Retirer le code inutilisé », puis « Voir les changements », « Branche traitée » et « Jeter ».

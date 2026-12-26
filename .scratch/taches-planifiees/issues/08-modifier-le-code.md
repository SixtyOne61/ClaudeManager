# Modifier le code dans un worktree

Status: ready-for-agent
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

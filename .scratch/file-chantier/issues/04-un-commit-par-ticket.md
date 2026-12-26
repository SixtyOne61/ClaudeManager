# Un commit par ticket

Status: done
Blocked by: 03

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Commande backend de commit **sans push** dans `src-tauri/src/vcs/git.rs` (même code que `approve` pour `add -A` + commit, sans la partie push ; HEAD détachée refusée), exposée par une commande Tauri. Renvoie le hash court, ou rien s'il n'y avait rien à commiter.
- Après un ticket réussi et option active : commit avec le message `<NN> <titre>` + ligne vide + `Chantier : <chemin du ticket>`, hash retenu dans la file et affiché.
- Consigne « Ne fais pas de commit : l'app s'en charge à la fin du ticket. » ajoutée après le premier message quand l'option est active.
- Échec → la file s'arrête avec l'erreur telle quelle.
- Option masquée et sans effet hors git.

## Vérifications

- Test Rust sur un dépôt temporaire : commit avec fichiers modifiés et non suivis, rien à commiter, HEAD détachée.
- À la main : file de deux tickets, deux commits, rien de poussé.

## Comments

- Fait. `vcs::git::commit` (même code qu'`approve` sans le push, `add_and_commit` partagé), commande `vcs_commit` ; test Rust `commit_without_push`. Consigne `NO_COMMIT_NOTE` ajoutée au premier message quand l'option est active et que le projet est en git. Vérification à la main pas encore faite.
- 2026-12-26 : `Signed-off-by` ajouté (`git commit --signoff`) quand le dépôt l'attend : l'utilisateur en a mis un à l'un de ses 200 derniers commits, ou `CONTRIBUTING.md` en parle. Vaut aussi pour Approuver (`add_and_commit` partagé). La signature GPG / SSH suit déjà la configuration git.

# Nettoyer sur place

Status: done
Blocked by: 05

Spec : [../spec.md](../spec.md), « Nettoyer sur place »

## Ce qu'on veut

- Exécution dans le dossier du projet, git seulement. Elle attend qu'aucune conversation du projet ne soit *en cours*.
- Consigne ajoutée par l'app : Corbeille obligatoire, aucun fichier suivi par git, conversations ouvertes et worktrees non commités ou non fusionnés exclus, liste des éléments supprimés avec leur taille.
- L'app fournit la commande de mise à la Corbeille pour Windows et macOS. Elle doit échouer plutôt que supprimer définitivement, par exemple pour un dossier trop gros pour la Corbeille.
- État git comparé avant et après : tout fichier suivi qui a changé devient un avertissement en tête du CR.
- Le formulaire explique que la Corbeille est une consigne et non un verrou, et que l'espace n'est libéré qu'une fois la Corbeille vidée.

## Vérifications

- Tests : contenu de la consigne, identifiants des conversations ouvertes, attente d'une conversation *en cours*, avertissement.
- À la main, **sur un projet factice seulement** : `node_modules` et `target` se retrouvent dans la Corbeille et se restaurent ; un dossier trop gros échoue sans être supprimé.

## Comments

- Fait. Commande de Corbeille : `src-tauri/src/trash_command.rs` ; données pour la consigne et comparaison git : `scheduled_tasks.rs` ; consigne : `prompt.ts` ; exécution et attente : `runner.ts` (`prepareClean`, `isHeld`). Tests : `scheduledTasksRunner.test.ts` (« nettoyer sur place »), `scheduledTasks.test.ts` (consigne), `scheduled_tasks.rs`, `trash_command.rs`.
- **Commande** : l'exécutable de l'app, `claude-manager trash "<chemin>"…`. Une ligne `OK` (avec la taille) ou `ERREUR` par chemin, code de sortie 1 si l'un échoue. Sous PowerShell, `| Out-String` est nécessaire : sans lui, PowerShell n'attend pas la fin d'une app sans console et perd sa réponse.
- **Dossier trop gros** : la bibliothèque `trash` n'échoue pas sous Windows, elle affiche « Voulez-vous le supprimer définitivement ? » et attend. La commande appelle donc `IFileOperation` elle-même et refuse toute suppression qui ne passe pas par la Corbeille. Les archives et le Chantier utilisent toujours la bibliothèque : cette question peut s'y poser.
- **Attente** : une conversation du projet *en cours*, ou qui attend une tâche de fond (un build), retient l'exécution, qui l'affiche. Un serveur de développement lancé en tâche de fond la retient donc aussi. Les autres exécutions passent devant.
- **Conversations épargnées** : toutes celles ouvertes, quel que soit le projet : onglets (en veille compris) et `claude` lancés hors de l'app. S'y ajoutent les worktrees des exécutions *Modifier le code* que l'app garde encore.
- **Avertissement** : seulement les fichiers suivis par git ; un log non suivi mis à la Corbeille n'en est pas un. Le projet doit être en git et lisible au départ, sinon *Échouée*.
- Essayé sous Windows sur un projet factice, avec `claude -p` et la vraie consigne : `node_modules` et `dist` à la Corbeille puis restaurés, `target` trop gros (fichier creux de 8 To) refusé et intact, fichiers suivis inchangés. Test à relancer à la main : `cargo test real_recycle_bin -- --ignored`.
- Reste à faire : macOS (`NSFileManager`, ni compilé ni essayé ici), et une exécution complète depuis l'app.

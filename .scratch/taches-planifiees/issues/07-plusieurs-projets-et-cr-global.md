# Plusieurs projets et compte rendu global

Status: done
Blocked by: 04

Spec : [../spec.md](../spec.md), « Rapport »

## Ce qu'on veut

- *Un par projet* : une exécution et un CR par projet coché, l'un après l'autre. L'échec d'un projet n'arrête pas les suivants.
- *Un seul, global* : une seule conversation *Hors projet*, qui reçoit la liste des projets et y accède par `--add-dir`. *Rapport* seulement.
- Un dossier introuvable est signalé dans le CR global sans bloquer les autres.
- État git comparé avant et après dans chaque projet git.

## Vérifications

- Tests : ordre, échec au milieu, dossier introuvable, chemins avec espaces.
- À la main : « Résume le travail de la semaine » sur trois projets, dans les deux formes.

## Comments

- Fait. Exécution : `src/modules/scheduledTasks/runner.ts` ; consigne du compte rendu global : `prompt.ts` ; `--add-dir` : `add_dir_args` dans `src-tauri/src/pty.rs`. Tests : `src/__tests__/scheduledTasksRunner.test.ts` (« un compte rendu par projet », « compte rendu global »), `scheduledTasks.test.ts`, `ptyRights.test.ts` et `pty.rs`.
- **Dossier introuvable, global** : dit à Claude dans la consigne, et ajouté par l'app comme avertissement du compte rendu (`folderMissing`). Aucun dossier trouvé : *Échouée*, rien n'est lancé.
- **État git illisible au départ** : en global, le projet est lu quand même, avec l'avertissement `notCompared`. Un par projet : *Échouée*, comme avant.
- **« Arrêter »** : depuis la tâche, arrête aussi ses projets qui attendent leur tour (la confirmation donne le nombre) ; depuis la partie Comptes rendus, seulement l'exécution choisie.
- **Ligne de la tâche** : montre le projet en cours, puis, une fois tout fini, le premier échec du dernier passage s'il y en a un, avec le nom du projet.
- `canRun` ne refuse plus que les autres actions (tickets 08 et 09).
- **« Discuter »** sur un compte rendu global rouvre la conversation sans `--add-dir` (droits habituels, choix du ticket 05) : Claude peut demander la permission de lire les projets.
- **Confiance du dossier** : si le dossier *Hors projet* n'a jamais été approuvé dans Claude Code, le premier compte rendu global peut échouer au lancement. L'onglet reste ouvert pour répondre, puis il faut relancer.
- Essayé avec Claude Code 2.1.358 (`claude -p`) : deux `--add-dir=<dossier>` avec des espaces, fichiers des deux dossiers lus.
- Reste à faire dans l'app avec le vrai Claude Code : « Résume le travail de la semaine » sur trois projets, dans les deux formes. La maquette n'a pas été essayée (navigateur indisponible).
- Claude Code installé par npm (`claude.cmd`, lancé par `cmd.exe`) : un dossier de projet dont le chemin serait interprété par `cmd` (`&` sans espace, `%`…) est refusé avec une erreur claire (`check_script_dirs` dans `pty.rs`).

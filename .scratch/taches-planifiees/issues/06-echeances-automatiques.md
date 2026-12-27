# Échéances automatiques et rattrapage

Status: done
Blocked by: 04

Spec : [../spec.md](../spec.md), « Échéances »

## Ce qu'on veut

- Échéances vérifiées à l'ouverture de l'app, chaque minute et à la sortie de veille du PC.
- Rattrapage unique à l'ouverture ; le CR indique l'heure prévue.
- L'échéance traitée est enregistrée **avant** le lancement, pour ne jamais lancer deux fois.
- Une exécution à la fois ; les autres sont affichées *En attente*.
- « Lancer maintenant » ne décale pas l'échéance suivante.
- PC gardé éveillé pendant une exécution. `KeepAwake` n'a qu'un seul état : le rendre partageable, pour que la file du Chantier et les tâches ne se relâchent pas l'une l'autre.
- Module désactivé : aucune échéance n'est traitée. À sa réactivation, pas de rattrapage des échéances passées.

## Vérifications

- Tests avec une horloge simulée : rattrapage, sortie de veille, arrêt entre l'enregistrement et le lancement, deux tâches à la même heure, file et tâche en même temps.
- À la main : une échéance app ouverte, une autre app fermée.

## Comments

- Fait. Échéances et PC éveillé : `src/modules/scheduledTasks/runner.ts` (`checkDue`). Demandeurs multiples : `src-tauri/src/keep_awake.rs`, sorti de `chantier_queue.rs`. Tests : `src/__tests__/scheduledTasksRunner.test.ts` (« échéances », « ordinateur éveillé ») et `keep_awake.rs`.
- **Sortie de veille** : pas d'évènement système. L'horloge est relevée toutes les 10 s et la vérification part dès que la minute a changé, donc au premier relevé après le réveil.
- **Jamais deux fois** : l'échéance traitée et son exécution *En attente* sont enregistrées ensemble, puis le démarrage, puis la conversation est lancée. App fermée avant le démarrage : l'exécution part à la réouverture. Après : *Échouée* (« app fermée »).
- **Tâche désactivée** : son échéance encore *En attente* est retirée aussitôt (ADR 0016). « Lancer maintenant » reste possible.
- **PC éveillé** : relâché quand l'exécution *Attend ta réponse*, comme une file en pause.
- **Pas encore pris en charge** (plusieurs projets, global, autres actions) : l'échéance est notée traitée sans rien lancer, et la ligne de la tâche le dit (`scheduledTasks.row.notYet`). À retirer avec `canRun` aux tickets 07 à 09.
- **Module réactivé** : aucune échéance passée n'est rattrapée, mais une exécution déjà *En attente* avant la désactivation repart (choix du ticket 04).
- Reste à faire dans l'app avec le vrai Claude Code : une échéance app ouverte, une autre app fermée, une sortie de veille. La maquette n'a pas été essayée.

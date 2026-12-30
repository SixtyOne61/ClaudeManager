# Tâches planifiées : ne pas tout bloquer sur une question

Status: wontfix
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : amélioration de l'existant.

## Constat

Une exécution qui attend une réponse retient toutes les suivantes (`isEngaged` et `nextRun`, `src/modules/scheduledTasks/runs.ts:143`). C'est voulu par la spec des tâches planifiées. Mais une seule question la nuit bloque tout jusqu'au matin.

## Proposition

- Un délai maximal d'attente réglable, commun à toutes les tâches.
- Au-delà, l'exécution passe *Échouée* avec sa raison, son terminal est fermé et la suivante part.
- La conversation reste reprenable, et le worktree et son travail sont gardés.
- L'app ne répond jamais à la question (ADR 0008).

## Décision

On ne le fait pas (30 décembre 2026) : le blocage voulu par la spec des tâches planifiées reste.

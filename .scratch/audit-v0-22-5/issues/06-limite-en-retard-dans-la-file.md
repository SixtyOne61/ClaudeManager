# Un événement « limite atteinte » en retard remet la file en attente

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : bug. Gravité : basse (course peu probable, pas reproduite).

## Constat

`rateLimited` (`src/modules/chantier/queueRunner.ts:384`) attend `api.usageLimits()` puis envoie l'événement sans revérifier l'état de la conversation. `reduce` (`queue.ts`, cas `rateLimited`) accepte l'événement dès que la file tourne, sans comparer le ticket. Si la conversation a repris entre-temps, ou si la file est passée au ticket suivant, elle se remet en attente.

## Ce qu'on veut

- Après l'attente, l'événement n'est envoyé que si la conversation est toujours arrêtée par la limite (comme dans `scheduledTasks/runner.ts`).
- L'événement d'un ticket qui n'est plus en cours est ignoré.
- Pendant une review, `rateLimited` sert aussi pour le reviewer : vérifier la bonne conversation.

## Vérifications

- Tests TS : reprise pendant l'attente → file en marche ; autre ticket en cours → file inchangée ; limite réelle → attente.

# Modèle, échéances et transitions

Status: done
Blocked by: 01

Spec : [../spec.md](../spec.md), « Échéances »

## Ce qu'on veut

Un module pur, sans interface ni disque, dans `src/modules/scheduledTasks/`.

- Types : tâche (champs de « Définir une tâche »), exécution, compte rendu.
- Prochaine échéance : chaque jour, jours de la semaine, jour du mois, à une heure locale. Un jour du mois absent devient le dernier jour du mois.
- Échéances manquées : un seul rattrapage, quel que soit leur nombre. Aucun après une création, une réactivation ou un changement de fréquence.
- Échéance ignorée si la même tâche tourne ou attend déjà.
- Transitions entre *En attente*, *En cours*, *Attend ta réponse*, *Attente de la limite*, *Terminée*, *Échouée* et *Sautée*. Une seule exécution à la fois, toutes tâches confondues ; une exécution qui attend une réponse retient les suivantes.
- Règles de validité : *global* seulement avec *Rapport* ; *Modifier le code* et *Nettoyer sur place* seulement sur des projets git.

## Vérifications

- Tests : les trois fréquences, le 31 en avril, février, changements d'heure d'été et d'hiver, plusieurs échéances manquées, chaque transition, chaque règle de validité.

## Comments

- Fait dans `src/modules/scheduledTasks/` : `task.ts` (tâche, validité), `schedule.ts` (échéances), `runs.ts` (exécutions, comptes rendus, transitions). Tests : `src/__tests__/scheduledTasks.test.ts`.
- Plusieurs échéances manquées : l'heure prévue retenue est la plus récente.
- Changement d'heure : 2 h 30 devient 3 h 30 le jour du passage à l'heure d'été ; le jour du passage à l'heure d'hiver, seule la première 2 h 30 compte.
- App fermée : seule l'exécution démarrée devient *Échouée*. Celles qui étaient *En attente* n'ont rien lancé et le restent (`afterRestart`).
- Ordre d'enregistrement à respecter par les tickets 04 et 06 : `takeDue` puis `start` sont enregistrés avant le lancement de la conversation.

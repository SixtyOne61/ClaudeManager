# Modèle, échéances et transitions

Status: ready-for-agent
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

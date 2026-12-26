# Échéances automatiques et rattrapage

Status: ready-for-agent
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

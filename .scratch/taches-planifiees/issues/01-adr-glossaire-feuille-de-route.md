# ADR, glossaire et feuille de route

Status: done
Blocked by: none

Spec : [../spec.md](../spec.md), « Principes »

## Ce qu'on veut

- **Nouvel ADR** (numéro suivant dans `docs/adr/`) : activer une tâche planifiée vaut accord pour ses exécutions. L'app fait seule trois choses : lancer la conversation, commiter sur une branche dédiée sans push, reprendre après la limite d'utilisation. Elle ne répond jamais à une permission.
- L'ADR dit aussi que la Corbeille et la lecture seule reposent en partie sur une consigne donnée à Claude, et note les options écartées : proposer avec un clic, tout autoriser d'office, commiter sur la branche en cours, app en arrière-plan.
- **GLOSSARY.md** : *Tâche planifiée*, *Exécution*, *Compte rendu*, chacun avec ses mots à éviter. Ajouter le module à la liste de *Module*. Lever l'ambiguïté avec « tâche » (liste de tâches d'une conversation) et « planification » (à éviter pour *File*).
- **docs/roadmap.md** : retirer « tâches planifiées » de *Écarté* et ajouter le module à l'ordre. Sa place dans l'ordre est à demander à l'utilisateur.

## Vérifications

- Aucune contradiction restante avec les ADR 0002, 0005, 0008 et 0009 ; liens valides.

## Comments

- Fait. ADR 0016, trois termes et le module dans GLOSSARY.md, feuille de route : le module passe en étape 4, avant le Téléphone (choix de l'utilisateur).
- Le glossaire dit « prévu, pas encore construit » : à retirer quand le module sera livré.

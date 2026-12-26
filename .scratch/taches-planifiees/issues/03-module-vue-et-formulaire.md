# Module, enregistrement, vue et formulaire

Status: ready-for-agent
Blocked by: 02

Spec : [../spec.md](../spec.md), « Vue Tâches planifiées »

## Ce qu'on veut

- Module *Tâches planifiées* dans `src/modules/index.ts`, désactivé par défaut (`modules.scheduledTasks`). Désactivé : rien n'apparaît ni ne se lance, les données restent.
- `scheduled-tasks.json` dans le dossier de l'app, écrit de façon atomique, sur le modèle de `queues.json`.
- Entrée dans la barre latérale et vue en onglet, partie **Tâches** : nom, projets, fréquence, prochaine échéance, dernier résultat, interrupteur, modifier, supprimer.
- Formulaire avec tous les champs de la spec. Les choix impossibles sont grisés avec leur raison. Mode de permission `auto` par défaut, avertissement pour `bypassPermissions`.
- Projet supprimé de l'app : retiré des tâches. Une tâche sans projet devient inactive.
- Textes en français et en anglais.

« Lancer maintenant » arrive au ticket 04 et les échéances automatiques au 06 : d'ici là, rien ne se lance.

## Vérifications

- Tests : enregistrement et relecture, fichier illisible, projet supprimé.
- À la main : créer, modifier, désactiver et supprimer une tâche ; redémarrer l'app ; couper puis réactiver le module.

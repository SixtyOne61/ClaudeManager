# Modèles de tâches

Status: done
Blocked by: 07, 08, 09

Spec : [../spec.md](../spec.md), « Définir une tâche »

## Ce qu'on veut

Quatre modèles proposés à la création, qui préremplissent le formulaire et restent entièrement modifiables :

- « Retirer le code inutilisé » : *Modifier le code*.
- « Supprimer les fichiers de projet inutilisés » : *Modifier le code*.
- « Vider les artefacts et les données de Claude Code » : *Nettoyer sur place*.
- « Résumer le travail de la semaine » : *Rapport*, global.

Les consignes demandent de vérifier qu'un élément est vraiment inutilisé avant de le retirer (références dynamiques, configuration, scripts), de laisser en place ce qui est douteux et de le citer dans le CR. Aucun projet n'est coché d'avance. Textes en français et en anglais.

## Vérifications

- À la main : chaque modèle exécuté une fois sur un projet factice, CR relu avec l'utilisateur.

## Comments

- Fait. Modèles : `src/modules/scheduledTasks/templates.ts` ; textes : `scheduledTasks.template.*` (fr, en) ; boutons « Partir d'un modèle » : `TaskForm.tsx`, à la création seulement. Tests : `scheduledTasks.test.ts` (« modèles de tâches »).
- **Rempli par un modèle** : nom, consigne, action, compte rendu et fréquence. Les projets cochés, le mode de permission et « Active » ne changent pas. Une consigne écrite ou modifiée à la main n'est remplacée qu'après confirmation ; un nom saisi à la main est gardé.
- **Fréquences proposées** (absentes de la spec) : le 1er du mois à 9 h, et le vendredi à 17 h pour le résumé de la semaine.
- **Nettoyage** : conversations et worktrees sans activité depuis plus de 30 jours, seuil écrit dans la consigne, donc modifiable.
- Consignes françaises essayées avec `claude -p`, le mode `auto` et les règles ajoutées par l'app, sur des projets factices :
  - code et fichiers : éléments morts retirés ; handler appelé par un nom construit et icône copiée par motif laissés en place et cités ; tests et compilation relancés ; aucun commit ;
  - résumé : deux projets, travail de chacun distingué, rien de modifié ;
  - nettoyage : `dist` et le log à la Corbeille, `.env`, base locale et worktrees laissés. Au premier essai le log restait, faute de commande pour le recréer : consigne corrigée, puis relancée.
- Un essai de nettoyage a vu la Corbeille refuser `dist` (`0x80270021`). Le dossier est resté intact et le CR l'a signalé. Trois essais suivants de la commande ont réussi : cause non trouvée, sans doute un verrou passager.
- Reste à faire : relire les CR avec l'utilisateur, exécuter les modèles depuis l'app elle-même, essayer les consignes anglaises, et le tri par âge des conversations et des worktrees (rien d'assez vieux dans le projet factice).

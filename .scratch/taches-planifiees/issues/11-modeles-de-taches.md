# Modèles de tâches

Status: ready-for-agent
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

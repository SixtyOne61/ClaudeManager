# Éditeur des reviewers dans l'onglet Review

Status: ready-for-agent
Blocked by: 04

Spec : [../spec.md](../spec.md) · Décision : [ADR 0010](../../../docs/adr/0010-l-app-ecrit-les-agents-de-claude-code.md)

## Ce qu'on veut

- Dans l'onglet Review des réglages, sous le pitch de base, une section « Reviewers spécialisés » :
  - liste des agents personnels puis de ceux du projet choisi (sélecteur de projet existant) : nom, description, emplacement, modèle, « masqué par l'agent du projet », erreur de lecture ;
  - **Créer** : emplacement (*ce projet* / *personnel*), nom, description, modèle (« Hérité des réglages Review », `opus`, `sonnet`, `haiku`, autre), prompt **pré-rempli avec le pitch de base** ;
  - **Modifier** : mêmes champs ; **Supprimer** avec confirmation qui donne le chemin ; **Ouvrir le fichier** dans l'éditeur du système ;
  - texte d'aide sur les outils : « Pour une review, seuls Read, Grep et Glob sont donnés, quoi qu'il soit écrit dans l'agent. » ;
  - erreurs de validation sur les champs ; conflit → « Le fichier a été modifié ailleurs : recharger ? » ; en p4, rappel de ce qui a été ouvert dans la changelist par défaut.
- Le lien « Gérer les reviewers… » / « Créer un reviewer… » du menu (ticket 03) ouvre cette section, sur le projet de la conversation.
- Textes dans `src/i18n/fr/review.ts` et `src/i18n/en/review.ts`.
- GLOSSARY.md : vérifier que *Reviewer spécialisé* correspond à ce qui est livré.

## Vérifications

- Tests Vitest de la logique du formulaire (validation, valeur « Hérité » → pas de modèle, pré-remplissage).
- À la main : créer, modifier (une clé ajoutée à la main est conservée), renommer, supprimer, conflit en modifiant le fichier à côté ; agent créé puis utilisé par `/pair-review <nom>`.

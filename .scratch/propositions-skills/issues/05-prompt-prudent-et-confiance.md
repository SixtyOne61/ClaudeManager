# Analyse : réponse « aucun » par défaut, contre-exemples et confiance

Status: resolved

## Pourquoi

Quand on demande au modèle si une conversation « pourrait devenir un skill », il trouve presque toujours une raison de dire oui : il penche vers `nouveau`. Le prompt actuel (`analysis_prompt`, `src-tauri/src/skills.rs`) ne donne aucune réponse par défaut et aucun contre-exemple. Les propositions sans intérêt finissent par atteindre le seuil.

## Ce qu'on veut

- **Réponse par défaut :** le prompt dit explicitement « Dans le doute, réponds `{"verdict":"aucun"}` : la plupart des conversations ne justifient pas un skill. »
- **Contre-exemples :** deux ou trois cas qui ne comptent pas, en une ligne chacun :
  - corriger un bug précis ;
  - expliquer du code ou répondre à une question ;
  - une tâche liée à ce seul changement, qui ne se refera pas telle quelle.
- **Confiance :** `nouveau` et `existant` portent un champ `"confiance"` (entier de 1 à 5).
  - Un `nouveau` dont la confiance est **inférieure à 4** est ignoré, comme `aucun`.
  - Pour `existant`, le rattachement est gardé quelle que soit la confiance : il compte une occurrence d'une proposition déjà repérée. On peut revoir ce choix si le bruit persiste.
  - Une confiance absente ou invalide vaut 3 : un `nouveau` sans confiance est donc ignoré.
- **Contrat :** à mettre à jour dans `analysis_prompt`, `parse_verdict` et la spec (`.scratch/propositions-skills/spec.md`, « Contrat de réponse »).

## Vérifications

- Tests de `skills.rs` :
  - `parse_verdict` lit la confiance (présente, absente, hors bornes) ;
  - `nouveau` avec confiance 3 → ignoré, avec 4 → enregistré ;
  - le prompt contient la réponse par défaut et les contre-exemples.
- `cargo test`.

## Comments

Fait : `analysis_prompt` (réponse « aucun » par défaut, contre-exemples, champ `confiance`), `parse_verdict` lit la confiance (nombre ou texte, 1 à 5, sinon 3), et `screen` ignore un `nouveau` de confiance < 4 (`MIN_NEW_CONFIDENCE`). Spec mise à jour (« Contrat de réponse »). Tests : `parses_confidence`, `screens_unsure_or_taken_new`, `prompt_lists_skills_and_proposals`.

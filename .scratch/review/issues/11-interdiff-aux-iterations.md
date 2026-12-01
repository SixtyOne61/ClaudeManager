# Boucle : n'envoyer au reviewer que ce qui a changé depuis sa dernière relecture

Status: resolved

## Pourquoi

`reviewer_followup` (`src-tauri/src/review/exchange.rs`) renvoie le **diff complet** à chaque itération, alors que le reviewer a déjà le précédent dans son contexte. Avec un diff de 60 000 caractères (environ 15 000 à 20 000 tokens) et 3 itérations, l'historique gagne environ 40 000 tokens. Ils sont relus à chaque tour suivant, et souvent sans cache, parce que le tour de l'auteur peut dépasser les 5 minutes de durée de vie du cache.

Les instantanés `diff-{n}.diff` sont déjà écrits dans le dossier de travail de la review (`write_diff`).

## Ce qu'on veut

- **Découpage :** une fonction pure découpe un diff complet par fichier (blocs `--- a/…` / `+++ b/…`), puis compare le diff N (dernier envoyé au reviewer) au diff N+1 :
  - **fichiers dont le diff a changé** : leur nouveau diff complet, par fichier ;
  - **fichiers nouveaux dans le diff** : leur diff ;
  - **fichiers qui ne sont plus dans le diff** (modification annulée) : listés ;
  - **fichiers inchangés** : listés par nom seulement, avec la mention « inchangé depuis ta dernière relecture ».
- **`reviewer_followup` :** envoyer cette différence au lieu de « Nouveau diff complet ». S'il n'y a aucun changement, le dire en une ligne.
- **Repli :** quand le reviewer n'a pas le diff précédent en contexte, on envoie le diff complet comme aujourd'hui :
  - première relecture ;
  - « Repasser par le reviewer » (`review_resume_loop`), où le terminal du reviewer a pu être relancé ;
  - instantané précédent introuvable.
- Garder la coupe à 60 000 caractères (`inline_diff`) sur ce qui est envoyé.
- Ne pas toucher au diff affiché dans la fenêtre de diff, qui reste complet.

## Vérifications

- Tests Rust : fichier modifié de nouveau, fichier inchangé, fichier ajouté, fichier retiré, aucun changement, repli sans instantané.
- `cargo test`.

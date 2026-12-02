# Nettoyage des fichiers « avant » temporaires

Status: done
Blocked by: 02

## Pourquoi

Voir [spec](../spec.md), « Fichiers temporaires ». Les `.uasset` font vite plusieurs Mo.

## Ce qu'on veut

- À la clôture d'une review (Approuver réussi) : supprimer `%TEMP%\claude-manager\diff\<conversation>\`.
- Au démarrage de l'app : supprimer tout `%TEMP%\claude-manager\diff\` (en tâche de fond, erreurs ignorées : un fichier peut être tenu par un éditeur Unreal encore ouvert).

## Vérifications

- Test Rust de la suppression d'un dossier de conversation (dossier absent = pas d'erreur).
- `cargo test`.

## Comments

- `vcs/external.rs` : `clear_conversation(session_id)` et `clear_all()`, sur `clear_conversation_in(root, id)` (testé : un seul dossier supprimé, dossier absent = Ok, identifiant vide / `.` / `..` / séparateurs / `:` refusé).
- Clôture : `review_approve` (review/mod.rs), seul chemin d'approbation du front, appelle `clear_conversation(author_id)` après un approve réussi, erreur ignorée. L'id de conversation est celui de l'auteur, que la fenêtre de review passera aussi à `vcs_open_external_diff` (ticket 03). `vcs_approve` n'est pas appelé par le front : inchangé, pas de changement front.
- Démarrage : `lib.rs`, `.setup`, `clear_all()` dans un thread, erreur ignorée.

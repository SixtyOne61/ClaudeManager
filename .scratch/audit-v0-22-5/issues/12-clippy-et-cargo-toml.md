# Avertissements clippy et métadonnées Cargo

Status: ready-for-agent
Blocked by: 09

Spec : [../spec.md](../spec.md)

Catégorie : sanity.

Dépend du ticket 09 pour rendre `clippy` bloquant dans la CI.

## Constat

- `cargo clippy --all-targets` : 41 avertissements dans la bibliothèque et 3 de plus dans les tests, surtout de style (`if` imbriqués, fonctions à trop d'arguments, module de tests au milieu de `lib.rs`).
- `src-tauri/Cargo.toml` contient encore « A Tauri App » et « you ».

## Ce qu'on veut

- Zéro avertissement. Les corrections automatiques sont relues ; un `allow` ciblé avec sa raison est accepté quand la correction nuirait à la lecture (commandes Tauri à beaucoup d'arguments).
- Vraie description et vrai auteur, repris de ce qui est déjà public dans le dépôt. Pas d'adresse e-mail.
- `cargo clippy --all-targets -- -D warnings` dans la CI.

## Vérifications

- `cargo test` passe, aucun changement de comportement.

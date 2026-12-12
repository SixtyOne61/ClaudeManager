# Review : instantané, diff tronqué et fils inconnus — erreurs avalées

Status: needs-triage
Catégorie: bug — Gravité: basse — CONFIRMÉ
Lignes supprimables: 0

## Constat
- `review/mod.rs:312` `let _ = std::fs::write(diff-n)` puis `read_snapshot(...).unwrap_or_default()` (l.453) : écriture échouée (disque plein, OneDrive) → le reviewer reçoit un diff vide ; `changed_since_approval` / `followup_diff` perdent leur référence.
- `review/exchange.rs:122-139` `inline_diff` (coupe à 60 000 octets) : liste les fichiers restants via `+++ b/` seulement → fichiers supprimés (`+++ /dev/null`) jamais listés ; la coupe `rfind("\n--- ")` peut tomber sur une ligne supprimée commençant par `-- ` (SQL/Lua).
- `review/mod.rs:678, 687` : `record_author_reply` / `set_resolved` ignorent le booléen → succès sur un id de fil inconnu (`review_reply`, lui, renvoie `threadNotFound`).
- `review/check.rs:119` : une erreur de `try_wait` est rapportée comme « délai dépassé ».
- `review/threads.rs:132` : « (résolution proposée) » détecté sans casse, retiré avec casse.
- `review/exchange.rs:85` : après « Repasser par le reviewer » (`iteration = 0`), le message dit « itération 0 ».

## Piste
Propager l'erreur d'écriture (ou garder le diff en mémoire) ; couper via `interdiff::split_files` ; renvoyer `threadNotFound`.

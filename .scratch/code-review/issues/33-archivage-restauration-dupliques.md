# Archivage / restauration / Corbeille : même logique recopiée, avec des écarts

Status: needs-triage
Catégorie: redondance — Gravité: moyenne — CONFIRMÉ
Lignes supprimables: ~60

## Constat
- Rust : boucle de restauration ×3 (`lib.rs:553-557`, `597-606`, `1025-1036`) avec des détachements différents (cause du bug hub du ticket 08) ; Corbeille + détachement ×2 (`lib.rs:633-637`, `664-669`).
- TS : `archiveProject`/`archiveHub` (App.tsx:1202-1234 / 1322-1355) et `restoreProject`/`restoreHub` (1236-1246 / 1357-1367) — même enchaînement, seules l'API et les clés i18n changent.

## Piste
Module Rust `archives` (`archive_one`, `restore_ids`, `trash_entry`) ; côté TS `archiveGroup`/`restoreGroup` dans un module testable.

# Verrous globaux tenus pendant des opérations de fichiers ou d'écriture terminal

Status: needs-triage
Catégorie: bug — Gravité: moyenne — CONFIRMÉ (config), PLAUSIBLE (pty)
Lignes supprimables: 0

## Constat
- **Config** : `state.config.lock()` tenu pendant `actions::restore` (copie récursive entre volumes) et `trash_archive` (Corbeille Windows, lente), en boucle — `restore_archive`, `restore_project`, `trash_archive`, `purge_expired_archives`, `hub_restore_inner` (lib.rs:545-682, 1021-1040). Bloque `get_config`, `scan`, `suggestions_snapshot` et tous les `emit_suggestions`. La purge tourne au démarrage puis toutes les heures → interface figée avec beaucoup d'archives expirées.
- **Terminaux** : `pty.rs:480-484` `write_all` + `flush` sous `sessions.lock()` ; en headless le thread de lecture appelle lui-même `write` (réponse DSR, l.556-559) → interblocage possible si l'entrée ConPTY est pleine. `launch` garde le verrou pendant `find_claude` + `spawn`.

## Piste
Copier les entrées sous verrou, faire les I/O hors verrou, réappliquer. Writer par terminal dans un `Arc<Mutex<…>>` propre.

# Aucune surveillance des conversations si ~/.claude/projects n'existe pas au démarrage

Status: needs-triage
Catégorie: bug — Gravité: moyenne — CONFIRMÉ (vérifié)
Lignes supprimables: 0

## Constat
`src-tauri/src/lib.rs:1128-1131` `start_watcher` : si `watcher.watch(&root, …)` échoue, `return` silencieux. Plus jamais de `sessions-changed`, `conversation-changed`, ni du thread des échanges, jusqu'au redémarrage. `activity.rs:419` et `context.rs:167` font eux `create_dir_all` avant.

## Scénario
Première installation, Claude Code jamais lancé : la première conversation créée depuis l'app n'apparaît pas en direct.

## Piste
`create_dir_all(&root)` avant `watch`.

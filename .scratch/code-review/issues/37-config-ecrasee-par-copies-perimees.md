# save_config remplace toute la config ; scan modifie et enregistre la config

Status: needs-triage
Catégorie: feature-mal-gérée — Gravité: moyenne — À discuter
Lignes supprimables: ~10

## Diagnostic
- `lib.rs:367-382` : le TS renvoie la config entière ; le backend ne protège que `archives`, `handoff_links`, `hubs`. Ce que le backend modifie de lui-même (projets oubliés par la purge, `projects[].archived`, préférences élaguées, liens Chantier) peut être écrasé par une copie TS périmée.
- `lib.rs:106-172` : `scan` (commande de lecture) prend le verrou 3 fois et peut écrire `config.json` 3 fois (`prune_conversations`, `worktrees::clean_config`, `prune_pending_prompts`) ; ScanResult ne renvoie pas la config → le front garde une copie périmée et la réenregistre.

## Pistes
Commandes ciblées ou fusion par champ côté Rust ; un seul `config::reconcile` sous un seul verrou ; config jointe au ScanResult.

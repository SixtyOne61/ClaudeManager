# Fichiers et tables en mémoire jamais purgés

Status: needs-triage
Catégorie: feature-mal-gérée — Gravité: basse — CONFIRMÉ (grep)
Lignes supprimables: 0

## Diagnostic
- Disque : `reviews/<auteur>/diff-<n>.diff` + `reviews/<auteur>.json` (un diff complet par itération, fichiers non suivis inclus), `changelists/<id>.json`, dossiers `state/` et `context/` (un fichier par conversation, pour toujours).
- Mémoire Rust : `ContextStore`, `MessageStore` (une entrée par `.jsonl` lu).
- Mémoire TS : `pty.ts` (`newWorktrees`, `forkSources`, `newNames`), `turns.ts` (`queues`, `states`), `suggestions.ts` (`seen`), `grill.ts` (`drafts`) ; timers `setTimeout` de queueRunner non annulés à l'arrêt du suivi.
- Doublon de vérification : `activity.rs:440` puis `effective` (l.406) vérifient deux fois `is_running`.

## Piste
Supprimer `reviews/<auteur>/` à la clôture (Approuver ou Abandonner) ; purger les stores dans `prune_conversations` ; nettoyer les maps TS à la fermeture d'une conversation.

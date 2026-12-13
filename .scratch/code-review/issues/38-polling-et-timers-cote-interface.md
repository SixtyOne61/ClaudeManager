# Polling et minuteurs côté interface là où des évènements existent

Status: done
Catégorie: feature-mal-gérée — Gravité: basse — À discuter
Lignes supprimables: ~20

## Diagnostic
- Purge des archives (archivePurge.ts) : règle en Rust mais déclenchée par un timer de l'interface au démarrage puis toutes les heures → minuteur côté backend lisant `Config`.
- Verdict de l'analyse Skills (lib.rs:896-907) relu « quelques fois » ; `messaging_name` relu toutes les 3 s (Hubs.tsx:404-462) ; ReviewCost (15 s), messages.ts (15 s), conversation.ts (3 s / 15 s) ; `readWithRetry` relit le `.jsonl` en boucle → s'abonner à `conversation-changed` / fin de tour.
- Deux sources de vérité pour « le terminal tourne » : Set local `running` de pty.ts (vide après rechargement de la webview) et `ptyApi.list()` ; queueRunner s'appuie sur le Set → peut sauter la review ou conclure « fermée » à tort.
- `api.vcsDetect` rappelé à chaque ticket par queueRunner → cache par projet.
- `queueRunner.itemOf` fait un `dispatch` pendant une simple recherche.

## Résolution
- Purge des archives : minuteur côté backend (`start_archive_purge`, lib.rs) qui lit `Config` au démarrage, toutes les heures et dès que `save_config` change le réglage ; bilan cumulé dans `archive_purge::PurgeWorker` (erreurs dédupliquées côté Rust), pris par l'interface au chargement et à l'évènement `archives-purged` (`archive_purge_report`). Plus de minuteur dans App.tsx.
- Relectures périodiques supprimées : nom de messagerie du coordinateur relu à chaque changement de son état (Hubs.tsx), coût de review relu à chaque `conversation-changed` de l'auteur ou du reviewer (ReviewCost), filets de 15 s / 3 s retirés de messages.ts et conversation.ts. `readWithRetry` relit à chaque `conversation-changed` de la conversation visée (3 s au plus) au lieu de 6 relectures à 400 ms (analyse Skills, hand off, boucle de review).
- « Le terminal tourne » : le backend diffuse `pty-started` / `pty-exited` à toutes les fenêtres ; `syncTerminals()` (main.tsx) remplit le Set de pty.ts depuis `pty_list` au chargement. turns.ts et loop.ts utilisent `isTerminalRunning` au lieu de `ptyApi.list()`.
- queueRunner : `vcsKind` détecte le gestionnaire de versions une fois par file en marche (oublié à son arrêt) ; `itemOf` ne fait plus de `dispatch`, `onActivity` enregistre la suite d'un hand off.

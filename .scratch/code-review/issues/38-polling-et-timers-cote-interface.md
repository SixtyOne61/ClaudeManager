# Polling et minuteurs côté interface là où des évènements existent

Status: needs-triage
Catégorie: feature-mal-gérée — Gravité: basse — À discuter
Lignes supprimables: ~20

## Diagnostic
- Purge des archives (archivePurge.ts) : règle en Rust mais déclenchée par un timer de l'interface au démarrage puis toutes les heures → minuteur côté backend lisant `Config`.
- Verdict de l'analyse Skills (lib.rs:896-907) relu « quelques fois » ; `messaging_name` relu toutes les 3 s (Hubs.tsx:404-462) ; ReviewCost (15 s), messages.ts (15 s), conversation.ts (3 s / 15 s) ; `readWithRetry` relit le `.jsonl` en boucle → s'abonner à `conversation-changed` / fin de tour.
- Deux sources de vérité pour « le terminal tourne » : Set local `running` de pty.ts (vide après rechargement de la webview) et `ptyApi.list()` ; queueRunner s'appuie sur le Set → peut sauter la review ou conclure « fermée » à tort.
- `api.vcsDetect` rappelé à chaque ticket par queueRunner → cache par projet.
- `queueRunner.itemOf` fait un `dispatch` pendant une simple recherche.

# Poids du contexte de départ par projet

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Pour chaque conversation, le « poids de départ » = entrée + cache écrit + cache lu de la **première** réponse principale (prompt système, CLAUDE.md, outils MCP, skills, premier message). Lu à la volée dans le scan (`sessions.rs`) et stocké dans le cache du scanner (incrémenter `CACHE_VERSION`).
- Vue projet : médiane des poids de départ des 10 dernières conversations, affichée discrètement dans l'en-tête (« Départ : ~38 k jetons »), avec une infobulle qui explique ce qui le compose et conseille de couper les serveurs MCP inutiles et d'alléger CLAUDE.md.
- Si `~/.claude.json` / `.mcp.json` du projet listent des serveurs MCP, les nommer dans l'infobulle (lecture seule).

## Vérifications

- Tests Rust ; `cargo test`, `npm run build`, `npm run i18n:check`.

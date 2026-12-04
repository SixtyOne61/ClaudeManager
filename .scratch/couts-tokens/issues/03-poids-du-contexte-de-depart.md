# Poids du contexte de départ par projet

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Pour chaque conversation, le « poids de départ » = entrée + cache écrit + cache lu de la **première** réponse principale (prompt système, CLAUDE.md, outils MCP, skills, premier message). Lu à la volée dans le scan (`sessions.rs`) et stocké dans le cache du scanner (incrémenter `CACHE_VERSION`).
- Vue projet : médiane des poids de départ des 10 dernières conversations, affichée discrètement dans l'en-tête (« Départ : ~38 k jetons »), avec une infobulle qui explique ce qui le compose et conseille de couper les serveurs MCP inutiles et d'alléger CLAUDE.md.
- Si `~/.claude.json` / `.mcp.json` du projet listent des serveurs MCP, les nommer dans l'infobulle (lecture seule).

## Vérifications

- Tests Rust ; `cargo test`, `npm run build`, `npm run i18n:check`.

## Comments

Implémenté :

- **Scan** : `SessionInfo::start_tokens` (`startTokens`) = entrée + cache écrit + cache lu de la première réponse principale (sous-agents et messages `<synthetic>` exclus), lu à la volée dans `sessions::read_session` (`message.usage`, sans décoder le contenu). `CACHE_VERSION` du scanner passe à 3. Test : `reads_start_weight_from_first_main_reply`.
- **Serveurs MCP** : nouveau module `mcp.rs` (lecture seule) et commande `mcp_servers(path)` : `mcpServers` de `~/.claude.json` (tous les projets), `projects["C:/…"].mcpServers` (ce projet, chemin comparé avec des `/` et sans casse sous Windows) et `.mcp.json` du projet (sauf `disabledMcpjsonServers`). `CLAUDE_CONFIG_DIR` respecté. Tests : `lists_user_local_and_project_servers`, `tolerates_missing_or_odd_files`.
- **Vue projet** : `src/startWeight.ts` (fonction pure, testée dans `src/__tests__/startWeight.test.ts`) : médiane des poids des 10 conversations les plus récemment créées qui en ont un. Affichée discrètement dans la sous-ligne de l'en-tête (« Départ : ~38 k jetons »), masquée sans donnée ; infobulle : composition, serveurs MCP déclarés (avec leur origine) et conseil (couper les MCP inutiles, alléger CLAUDE.md).
- **devMock** : poids de départ sur toutes les conversations fictives ; SiteVitrine déclare deux serveurs MCP.

Vérifié : `cargo test`, `npx vitest run`, `npm run build`, `npm run i18n:check`.

Non vérifié : rendu réel dans `npm run dev` / l'app Tauri (pas de serveur lancé), et valeurs sur de vraies conversations (l'ancien cache du scanner est simplement relu au premier lancement).

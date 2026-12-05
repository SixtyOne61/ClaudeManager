# Sous-agents dépliables

Status: resolved

Spec : [../spec.md](../spec.md)

## Constat

Les lignes `isSidechain` sont ignorées et un appel `Task` / `Agent` n'affiche que sa description. Selon la version de Claude Code, le fil du sous-agent est soit dans le `.jsonl` principal (`isSidechain: true`), soit dans le dossier compagnon `<id>/subagents/*.jsonl` (à vérifier sur de vraies sessions de `~/.claude/projects`).

## Ce qu'on veut

- Une commande Tauri `subagent_read(session_id, cwd, tool_use_id)` qui retrouve le fil du sous-agent lancé par cet appel et le renvoie sous forme d'`Entry` (mêmes règles que `read_chunk`, tronqué au besoin).
- Dans `ConversationActions`, l'action `Task`/`Agent` devient dépliable : au dépliage, le fil est lu (à la demande, pas avant) et affiché en retrait (textes + actions compactes), avec le type d'agent et le résultat final.
- Rafraîchi tant que le sous-agent tourne (sur `conversation-changed`).
- Lecture tolérante : introuvable → message « Fil du sous-agent indisponible ».

## Vérifications

- Tests Rust sur des fixtures des deux formats ; `cargo test`, `npm run build`, `npm run i18n:check`, `devMock.ts`.

## Comments

Fait.

- Constaté sur les sessions locales (Claude Code récent) : aucune ligne `isSidechain: true` dans les `.jsonl` principaux ; chaque sous-agent a son fichier `<id>/subagents/agent-<agentId>.jsonl` (toutes ses lignes `isSidechain: true` avec `agentId`) et un `agent-<agentId>.meta.json` (`toolUseId` de l'appel, `agentType`, `finished: true` une fois fini, absent pendant qu'il tourne ou s'il a été interrompu). Le résultat de l'appel porte `toolUseResult.agentId` (`status: "async_launched"` pour un sous-agent en arrière-plan). Le rapport final est l'appel `SubagentHandback` (`input.message`), sinon le dernier texte.
- `subagents.rs` : `subagent_read(session_id, cwd, tool_use_id)` → `{ found, agentType, entries, headSkipped, finished, result }`. Recherche : `.meta.json` dont `toolUseId` correspond (liste des fichiers via `usage::subagent_files`, rendue publique), sinon `agent-<agentId>.jsonl` d'après le résultat de l'appel, sinon (ancien format) lignes `isSidechain` du fichier principal : par `agentId` s'il est écrit, sinon à partir du message dont le texte est la consigne de l'appel, en suivant `parentUuid` (sous-agents entremêlés séparés). Entrées : mêmes règles que `read_chunk` (`conversation::parse_sidechain_line`), résultats d'outils en aperçu, 400 dernières entrées au plus. Introuvable → `found: false`.
- Le watcher émet `conversation-changed` (id de la conversation parente) quand un `subagents/*.jsonl` change.
- `ConversationActions` : une action `Task` / `Agent` dépliée lit le fil (`useSubagent`, pas avant) et l'affiche en retrait : type d'agent, consigne, textes, actions compactes, résultat final ; relu à chaque `conversation-changed` tant que `finished` est faux. Introuvable : « Fil du sous-agent indisponible » puis le résultat de l'appel. Textes FR/EN.
- Tests Rust : dossier compagnon (avec et sans `.meta.json`, en cours / fini), lignes `isSidechain` entremêlées dans le fichier principal, introuvable, fil long. `real_subagents` (ignoré) relit les vraies sessions : 50 appels `Agent` lus, tous retrouvés, 9 à 93 ms. `devMock.ts` : un sous-agent qui avance jusqu'à son rapport, un autre introuvable ; vérifié dans le navigateur (serveur `npm run dev` déjà lancé).

Non vérifié : ancien format sur une vraie session (aucune en local, fixtures synthétiques seulement) ; rendu dans l'app Tauri avec un sous-agent réellement en cours.

# Sous-agents dépliables

Status: ready-for-agent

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

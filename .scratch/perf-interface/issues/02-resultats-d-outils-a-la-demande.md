# Résultats d'outils chargés au dépliage

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- `read_chunk` n'envoie plus que les 300 premiers caractères d'un résultat d'outil (`preview`), sa taille totale et `isError`.
- Nouvelle commande `tool_result_read(session_id, cwd, line, tool_use_id)` qui relit la ligne (position connue) et renvoie le texte complet, tronqué à `MAX_TEXT_CHARS`.
- `ConversationActions` demande le texte au dépliage, avec un petit indicateur de chargement ; garde le texte en mémoire tant que la conversation est ouverte.
- Les usages qui ont besoin du texte complet (hand off `last_reply`, review, Grill, messages entre conversations…) passent par le backend et ne sont pas touchés : vérifier chaque usage de `ToolResult.text` côté TS.

## Vérifications

- Tests Rust ; `cargo test`, `npm run build`. Mesurer la taille de la charge utile d'une première lecture avant / après.

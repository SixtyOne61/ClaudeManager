# Résultats d'outils chargés au dépliage

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- `read_chunk` n'envoie plus que les 300 premiers caractères d'un résultat d'outil (`preview`), sa taille totale et `isError`.
- Nouvelle commande `tool_result_read(session_id, cwd, line, tool_use_id)` qui relit la ligne (position connue) et renvoie le texte complet, tronqué à `MAX_TEXT_CHARS`.
- `ConversationActions` demande le texte au dépliage, avec un petit indicateur de chargement ; garde le texte en mémoire tant que la conversation est ouverte.
- Les usages qui ont besoin du texte complet (hand off `last_reply`, review, Grill, messages entre conversations…) passent par le backend et ne sont pas touchés : vérifier chaque usage de `ToolResult.text` côté TS.

## Vérifications

- Tests Rust ; `cargo test`, `npm run build`. Mesurer la taille de la charge utile d'une première lecture avant / après.

## Comments

Fait. `conversation_read` n'envoie plus que l'aperçu des résultats d'outils (300 caractères, `partial`), avec `size` (longueur complète) et `offset` (position de la ligne). La nouvelle commande `tool_result_read(session_id, cwd, offset, line, tool_use_id)` relit la ligne à sa position, ou la retrouve par son numéro si le fichier a été réécrit. `ActionDetails` demande le texte au dépliage (`useToolResultText`) : il affiche l'aperçu et « Chargement du résultat (N caractères)… », puis le texte complet, gardé en mémoire tant que la conversation est ouverte.

Usages de `ToolResult.text` : côté Rust (hand off, review, skills, `read_head`), `read_chunk` garde le texte complet ; seule la commande de l'interface applique l'aperçu. Côté TS, seuls les détails d'une action affichent le texte ; l'infobulle d'erreur d'un message entre conversations se contente de l'aperçu.

Mesure (première lecture, JSON envoyé à l'interface, `measure_first_read_payload`) :

| Conversation | Avant | Après |
| --- | --- | --- |
| 4,1 Mo (298 entrées) | 393 Ko | 199 Ko (−49 %) |
| 4,1 Mo (330 entrées) | 512 Ko | 238 Ko (−53 %) |
| 2,0 Mo (176 entrées) | 275 Ko | 124 Ko (−55 %) |

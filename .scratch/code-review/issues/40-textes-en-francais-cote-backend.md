# Textes français fabriqués par le backend et relus par l'interface ou par la détection

Status: done
Catégorie: feature-mal-gérée — Gravité: basse — À discuter
Lignes supprimables: ~5

## Diagnostic
- `conversation.rs:833` fabrique « N tâche(s) » que `ConversationActions.tsx:382-384` reparse avec `parseInt` → titre vide, le TS compte `todos.length`.
- Messages envoyés à Claude figés en français (handoff.rs:69-128, hubs.rs:178, skills.rs:262-301 / 423-440, limits.rs:162) ; `review/request.rs:57` reconnaît le premier message de suite par ce texte français → traduire un jour ces messages casserait la détection. Marqueur indépendant de la langue.
- Erreurs brutes hors `ui_err`, non traduites : attachments.rs:32/45/48, chantier_queue.rs:32-34, lib.rs:836 (`chantier_open`).

## Comments

Traité :
- TodoWrite : le backend n'écrit plus de titre (« N tâche(s) ») ; `toolDetail` (le `parseInt` côté TS, qui lisait un `detail` toujours vide) et la clé `conversation.actions.todoCount` sont supprimés. L'interface compte `todos.length`.
- Hand-off : le résumé du premier message de suite est entre balises `<handoff-summary>` … `</handoff-summary>` ; `summary_in_first_message` (utilisé par review/request.rs) le reconnaît à ces balises, plus au texte français. Les suites créées avant ce changement ne sont plus reconnues : leur premier message passe comme un message ordinaire (coupé à 1 500 caractères au lieu de 3 000).
- Les marqueurs `[Review…]` et `skills::MARKER` sont des constantes partagées entre écriture et détection : traduire le reste du message ne casse rien. Laissés tels quels. Les messages envoyés à Claude restent en français (pas de traduction demandée).
- Erreurs codées : `attachments.imageSaveFailed` (save_pasted_image), `chantier.queueSaveFailed` (chantier_queue::save), `chantier.openFailed` (chantier_open), en fr et en.

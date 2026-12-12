# Textes français fabriqués par le backend et relus par l'interface ou par la détection

Status: needs-triage
Catégorie: feature-mal-gérée — Gravité: basse — À discuter
Lignes supprimables: ~5

## Diagnostic
- `conversation.rs:833` fabrique « N tâche(s) » que `ConversationActions.tsx:382-384` reparse avec `parseInt` → titre vide, le TS compte `todos.length`.
- Messages envoyés à Claude figés en français (handoff.rs:69-128, hubs.rs:178, skills.rs:262-301 / 423-440, limits.rs:162) ; `review/request.rs:57` reconnaît le premier message de suite par ce texte français → traduire un jour ces messages casserait la détection. Marqueur indépendant de la langue.
- Erreurs brutes hors `ui_err`, non traduites : attachments.rs:32/45/48, chantier_queue.rs:32-34, lib.rs:836 (`chantier_open`).

# Raisonnement repliable

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Constat

`src-tauri/src/conversation.rs` ignore les blocs `thinking` (« non affichés »). Selon la version de Claude Code, le texte du raisonnement est présent ou vide (seule la signature est gardée).

## Ce qu'on veut

- Nouvelle entrée `Entry::Thinking { line, uuid, text, truncated }` quand le texte n'est pas vide (tronqué à `MAX_TEXT_CHARS`).
- Dans le tour de Claude, un bloc repliable « Raisonnement » (fermé par défaut, en gris, police plus petite), au même endroit que le bloc dans la réponse.
- Réglage *Affichage* : « Afficher le raisonnement de Claude » (activé par défaut ; désactivé = entrées masquées).
- Ne pas inclure le raisonnement dans la recherche globale (`search.rs`) : inchangé.

## Vérifications

- Tests Rust : thinking avec texte → entrée ; texte vide → rien.
- `cargo test`, `npm run build`, `npm run i18n:check`, `devMock.ts` montre un raisonnement.

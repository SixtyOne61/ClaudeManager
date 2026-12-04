# Raisonnement repliable

Status: resolved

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

## Comments

Fait (avec le ticket 04, mêmes fichiers).

- `conversation.rs` : `Entry::Thinking { line, uuid, text, truncated }` quand le texte du bloc `thinking` n'est pas vide (tronqué à `MAX_TEXT_CHARS`) ; `redacted_thinking` et texte vide : rien. Sur les sessions locales relevées, la plupart des blocs n'ont que la signature (texte vide) : rien ne s'affiche alors. `search.rs` inchangé.
- `conversation.ts` : élément `thinking` d'un tour de Claude (`regroup`, à sa place dans la réponse ; il sépare les groupes d'actions qui l'entourent). `editableMessage` : un raisonnement n'empêche pas de modifier le dernier message (pas encore de texte de réponse).
- `ConversationView.tsx` : `ThinkingBlock` (memo) replié par défaut, gris, plus petit, Markdown rendu à l'ouverture. Sans `data-uuid` : la recherche globale continue de viser le texte de la même ligne.
- Réglage *Affichage* « Afficher le raisonnement de Claude » : `config.rs` `show_thinking` (`true` par défaut, `#[serde(default)]`, sans changement de `CONFIG_VERSION`), `api.ts` `showThinking`, `Settings.tsx`, fourni à la vue par `ShowThinkingContext` (App). Désactivé : les éléments `thinking` sont retirés avant le regroupement (les actions qu'ils séparaient se regroupent).
- Tests : Rust `thinking_with_text_only`, `show_thinking_default_when_missing` ; Vitest : raisonnement dans la référence de `regroup`, suite reconnue avec le raisonnement filtré.
- `devMock.ts` : raisonnement en tête du premier tour de la conversation de démonstration.

À vérifier à la main : rendu dans `npm run dev` / `tauri dev` (non lancé ici).

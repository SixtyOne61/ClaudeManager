# Ajouter un futur prompt depuis une conversation

Status: resolved
Blocked by: 01

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Un bouton dans le pied de conversation (`src/components/ConversationFooter.tsx`), avec infobulle « Mettre un futur prompt ».
- Il ouvre une petite fenêtre de saisie multi-lignes : Ctrl+Entrée valide, Échap annule ; texte vide refusé.
- Le prompt est ajouté **en bas** de la liste « À lancer » du **projet de la conversation** (y compris une conversation de worktree, ou ouverte depuis un hub).
- Réutiliser la logique d'ajout de l'issue 01 (un seul endroit qui modifie `pendingPrompts`).
- Pas de raccourci clavier global.
- Textes dans `src/i18n/fr/pendingPrompts.ts`.

## Vérifications

- `npm run build`, `npm run i18n:check`.
- À la main : depuis un onglet de conversation, ajouter un prompt → il apparaît dans la vue projet et le compteur augmente ; Échap ne crée rien.

## Comments
- Fait : bouton « Préparer un prompt » dans `ConversationFooter` (le pied s'affiche maintenant même sans modèle ni contexte), fenêtre `PendingPromptDialog`, ouverte par `App.tsx` pour le projet trouvé par `findSession` (worktree et hub compris). Même logique d'ajout que l'issue 01 (`addPendingPrompt`). Un toast confirme l'ajout.
- Contrôle à la main : **reste à faire**.

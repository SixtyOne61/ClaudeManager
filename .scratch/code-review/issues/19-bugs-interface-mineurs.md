# Petits bugs d'interface (états, courses, effets)

Status: needs-triage
Catégorie: bug — Gravité: basse
Lignes supprimables: ~8

## Constats
- **CONFIRMÉ** `ProjectView.tsx:163-182` : la branche courte (`!deep || query < 2`) ne remet pas `searching` à false et le nettoyage annule le `finally` → « … » de recherche plein texte affiché indéfiniment (taper « abc » puis effacer vite).
- **CONFIRMÉ** `api.ts:963-967` `localizeScan` : le titre de repli « Session xxxx » est écrit dans l'objet au scan, avant `applyLanguage` au démarrage et non retraduit au changement de langue → traduire au rendu (`titleSource === "none"`).
- **CONFIRMÉ** `App.tsx:988, 1013-1016` : hand off et fermeture du reviewer retirent l'onglet par `filter` au lieu de `dropTab` (l.826) → l'ordre des groupes saute. Une seule `removeTerminal`.
- **CONFIRMÉ** `turns.ts` `publish(authorId, job.threadId ?? "")` : le marqueur `""` (tâche sans fil) n'est pas documenté ; `ApproveBar`/CommitMessage affiche « L'auteur rédige… » aussi pour l'erreur de push envoyée à l'auteur → champ `kind` sur `AuthorJob`.
- **PLAUSIBLE** `ConversationView.tsx:106-121` : le `useLayoutEffect([newLine])` lit `pendingFocus.current` avant que l'effet passif (l.153) ne le mette à jour → saut visible vers « Nouveau » puis vers le résultat.
- **PLAUSIBLE** `ConfirmCard.tsx:21` : `answered` remis à faux seulement si le titre change → boutons grisés si la même boîte reste/réapparaît. Réinitialiser sur l'identité de `prompt` ou `key`.
- **PLAUSIBLE** `Hubs.tsx:359-363` : cas d'un hub archivé traité à la l.359 mais pas l.360 ni pour « Retirer de <hub> ».
- **PLAUSIBLE** `UsageView.tsx:77, 109` : `bounds` de la nouvelle période avec le `report` de l'ancienne jusqu'à la réponse.
- **PLAUSIBLE** `ReviewWindow.tsx:96-109` : `reload` sans garde `alive` ; l'effet l.161 se réabonne à chaque `reload` et remet `wasRunning` à false → la fin d'un tour de l'auteur ne rafraîchit pas le diff.
- **PLAUSIBLE** `runner.ts` : `closeRun` pendant `run_integrated` tue une clé pas encore enregistrée → processus orphelin.

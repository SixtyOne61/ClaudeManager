# Petits bugs d'interface (états, courses, effets)

Status: done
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

## Résolution
- ProjectView : `searching` remis à faux dans la branche courte.
- Titre de repli : `localizeScan` ne mute plus le scan et `scanStore` le rejoue à chaque changement de langue (`onLanguageChange`). Retraduction au changement de langue plutôt qu'au rendu : une conversation provisoire a `titleSource: "none"` avec un vrai titre.
- App.tsx : hand off et fermeture du reviewer passent par `dropTab`.
- File de l'auteur : `AuthorJob.task` (`thread` / `commitMessage` / `pushError`) remplace `threadId` et le marqueur `""` ; « L'auteur rédige… » ne s'affiche plus pour l'erreur de push.
- ConversationView : `pendingFocus` mis à jour par un effet de mise en page déclaré avant celui de la ligne « Nouveau ».
- ConfirmCard : `answered` réinitialisé sur l'identité de `prompt` (stable tant que l'écran ne change pas, voir `samePrompt`).
- Hubs : un hub archivé n'est plus le hub « actuel » nulle part (choix initial, « quittera », « Retirer de »).
- UsageView : déjà corrigé (les `keys` de la période sont rangées avec le `report` depuis le ticket 16).
- ReviewWindow : seule la dernière lecture s'applique ; l'abonnement à l'activité ne dépend plus de `reload`.
- runner.ts : refermé/arrêté pendant `subscribePty` ou `run_integrated` → désabonnement / kill une fois la clé enregistrée.

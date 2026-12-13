# TerminalView : 22 props

Status: done
Catégorie: redondance — Gravité: basse — Suivi des tickets 36 et 41
Lignes supprimables: ~?

## Constat
Le ticket 41 a sorti les automates de lecture d'écran dans `src/components/terminalWatches.ts` (TerminalView : 1 057 → 805 lignes), mais l'interface `Props` de `src/components/TerminalView.tsx` a toujours 22 champs (noté dans « Reste » du ticket 36).

## Piste
Regrouper les props par rôle (rappels vers l'hôte, état de la conversation, réglages) ; une partie peut venir de l'objet stable `ConversationHost` déjà passé à `TerminalStack` (ticket 36).

## Résolution
`TerminalView` prend 6 props : `term`, `active`, `focus`, `lineage`, `on` (`TerminalActions`, actions déjà liées à la conversation ; absente = fonction désactivée : `checkSkill`, `review`, `board`) et `options` (`TerminalOptions` : `sleepAfterMs`, `cacheAlertPercent`, `permissionCards`). `TerminalSlot` les mémorise. Les gardes sur les actions toujours fournies (hand off, suggestions, frappe, lignée) sont retirées. `tsc` OK, vitest 372/372.

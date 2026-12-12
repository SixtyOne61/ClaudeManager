# TerminalView (1 057 lignes) : quatre automates de lecture d'écran entremêlés

Status: needs-triage
Catégorie: feature-mal-gérée — Gravité: basse — À discuter
Lignes supprimables: ~20

## Diagnostic
`TerminalView.tsx:345-653` : confiance du dossier, confirmation, permission, questions et garde-fous, chacun avec son intervalle, sa ref miroir (`permRef`, `askRef`, `askListRef`) et ses transitions `setUp((u) => u === "manual" ? u : X)` répétées. Aucune fuite trouvée (intervalles et abonnements nettoyés, `term.dispose()` OK). Le polling d'écran est inévitable (pas d'évènement xterm).

## Piste
Hooks `useTrustWatch`, `useConfirmWatch`, `usePermissionCard`, `useQuestionCard` + petit reducer pour `up`.

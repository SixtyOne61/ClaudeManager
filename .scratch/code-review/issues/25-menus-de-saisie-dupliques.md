# Trois hooks de menu de saisie quasi identiques (/, @, reviewer)

Status: needs-triage
Catégorie: redondance — Gravité: moyenne — CONFIRMÉ
Lignes supprimables: ~140

## Constat
`components/SlashMenu.tsx:32-183`, `components/FileMenu.tsx:26-179`, `modules/review/ReviewerMenu.tsx` (hook de complétion) : caret, `dismissed`, cache puis rechargement, sélection bornée, `onKeyDown` ↑ ↓ Tab Entrée Échap (~30 lignes identiques), `requestAnimationFrame` + `setSelectionRange`, `useLayoutEffect` de défilement, structure `slash-menu/slash-list/slash-help`. Seuls diffèrent la source, le filtrage, `pick` et le rendu d'une ligne.

Deux classements flous divergent aussi : `palette.ts` `fuzzyScore(word, text)` et `slashCommands.ts` `fuzzyScore(s, q)` (arguments inversés).

## Piste
`useCompletionMenu({ query, load, rank, apply })` + composant `CompletionList` ; un seul `fuzzyScore`.

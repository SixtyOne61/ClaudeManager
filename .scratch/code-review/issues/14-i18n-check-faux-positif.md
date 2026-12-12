# Le contrôle i18n échoue en permanence sur 3 clés construites dynamiquement

Status: needs-triage
Catégorie: bug — Gravité: moyenne — CONFIRMÉ (vérifié)
Lignes supprimables: 0 (+1)

## Constat
`npm run i18n:check` signale `review.agents.error.{unreadable,missingHeader,invalidHeader}` comme inutilisées et sort en code 1. Elles sont lues par `ReviewerAgentsEditor.tsx:226` : `` t(`review.agents.error.${a.error}`) ``. `DYNAMIC` (scripts/i18n-check.mjs:19) ne connaît que `error.` et `slash.builtin.`. **Ne pas supprimer ces clés.**

## Piste
Ajouter `/^review\.agents\.error\./` à `DYNAMIC`, ou écrire les 3 clés en entier via un `switch` (convention « clés écrites en entier » de queueRunner.ts / ReviewSettings.tsx).

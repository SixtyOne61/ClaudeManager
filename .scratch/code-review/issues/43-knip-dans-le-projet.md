# Ajouter knip au projet

Status: ready-for-agent
Catégorie: outillage — Gravité: basse — Suivi du ticket 24
Lignes supprimables: 0

## Constat
Le ticket 24 a retiré 119 `export` inutiles, mais rien n'empêche qu'ils reviennent : knip n'a pas pu être ajouté (téléchargement du paquet refusé pendant la session).

## Piste
`knip` en dépendance de développement, script `npm run knip`, configuration qui ignore les exports gardés exprès pour les tests (`questionPrompt`, `grill.emptyDraft`, `i18n/translate`).

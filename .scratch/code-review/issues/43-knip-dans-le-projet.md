# Ajouter knip au projet

Status: done
Catégorie: outillage — Gravité: basse — Suivi du ticket 24
Lignes supprimables: 0

## Constat
Le ticket 24 a retiré 119 `export` inutiles, mais rien n'empêche qu'ils reviennent : knip n'a pas pu être ajouté (téléchargement du paquet refusé pendant la session).

## Piste
`knip` en dépendance de développement, script `npm run knip`, configuration qui ignore les exports gardés exprès pour les tests (`questionPrompt`, `grill.emptyDraft`, `i18n/translate`).

## Résolution
`knip` en dépendance de développement, script `npm run knip`, sans fichier de configuration : les tests comptent comme points d'entrée, donc les exports gardés pour eux ne sont pas signalés. Premier passage : 7 `export` en trop apparus depuis le ticket 24 (`screen.UP/DOWN`, `Completion`, `ConversationState`, `TerminalOptions`, `ModuleSettingsProps`, `AutoUp`), retirés ; `npm run knip` ne signale plus rien.
`npm i` avait retiré `@emnapi/core` et `@emnapi/runtime` du lock : remis depuis le lock précédent, `npm ci` OK. `tsc` OK, vitest 372/372, i18n OK.

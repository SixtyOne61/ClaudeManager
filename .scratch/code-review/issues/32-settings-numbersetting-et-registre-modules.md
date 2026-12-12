# Réglages : NumberSetting réimplémenté 3 fois, onglets de modules recopiés

Status: needs-triage
Catégorie: redondance — Gravité: moyenne — CONFIRMÉ
Lignes supprimables: ~60

## Constat
- `Settings.tsx:82-149` + JSX l.220-340 : seuil, veille et jours de Corbeille répètent état texte / parse / borne / commit au blur / fusion à la fermeture, alors que `NumberSetting` (l.433-481, déjà utilisé l.343) fait exactement ça, commit au démontage compris. Seul le prompt de hand off garde la logique faite main.
- `Settings.tsx:13-18, 47-49, 66-69, 181-183` recopie labelKey, `enabled` et imports des modules déjà décrits dans `modules/index.ts:20-42`.

## Piste
`<NumberSetting>` partout ; ajouter `SettingsPanel` à `ModuleInfo` et dériver onglets et panneaux de `MODULES`.

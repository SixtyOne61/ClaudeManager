# Un double-clic sur « Mettre à jour » lance deux traductions en parallèle

Status: needs-triage
Catégorie: bug — Gravité: moyenne — CONFIRMÉ (vérifié)
Lignes supprimables: 0

## Constat
`src/i18n/translate.ts:204-214` `startTranslation` teste `translationRunning()` puis `await readFile(code)` avant `publish`. Pendant l'aller-retour IPC un second appel passe le test → deux jeux de workers, deux objets `file`, chaque `languageWrite` écrase les lots de l'autre ; `cancelled` global partagé.

## Piste
Publier le job (ou poser un drapeau `starting`) de façon synchrone avant le premier `await`.

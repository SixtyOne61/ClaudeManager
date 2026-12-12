# Valeurs par défaut TS qui doublent le serde(default) du Rust

Status: needs-triage
Catégorie: code-mort / redondance — Gravité: moyenne — CONFIRMÉ
Lignes supprimables: ~30

## Constat
`Config` et ses sous-structures sont `#[serde(default)]` (config.rs:396, 458-485 ; `Modules`, `SkillSettings`, `SuggestionSettings`, `ChantierSettings`, `ReviewSettings`) : `get_config` renvoie toujours ces champs. Les types TS optionnels (`?:` dans api.ts) entretiennent l'illusion qu'ils peuvent manquer, et les `?? DEFAULT_…` recopient à la main les valeurs Rust (60, 30, 30, 15, 7, 3…).

## Emplacements
`suggestions.ts` (seuil, `DEFAULT_CONTEXT_THRESHOLD`), `sleep.ts` (`?? 30`), `archivePurge.ts` (`?? 15`, `=== false`), `Settings.tsx:111, 125`, `modules/skills/settings.ts` (DEFAULTS 7/3), `modules/review/settings.ts:16-20` (`REVIEW_DEFAULT_MAX_ITERATIONS`), `modules/chantier/settings.ts`, `notifications.ts`. Commentaires « valeurs par défaut pour un vieux fichier » faux.

## Piste
Champs non optionnels dans api.ts, suppression des replis ; le cas devMock se règle dans le mock.

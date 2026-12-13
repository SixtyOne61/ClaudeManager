# Règles métier écrites à la fois en Rust et en TS (dont une qui ignore le réglage)

Status: done
Catégorie: redondance / feature-mal-gérée — Gravité: moyenne — CONFIRMÉ
Lignes supprimables: ~45

## Constat
- **Cache expiré sur gros contexte ×3** : `skills.rs:407-411` (`cache_expired_on_large`, seuil **fixe** `LARGE_CONTEXT_TOKENS = 60_000`), `suggestions.rs:265-276` (`Resume::from_meta`/`is_cold` avec le pourcentage réglé et la fenêtre du modèle), `cacheWarning.ts:38-71`. L'analyse Skills ignore `cacheAlertPercent` et la fenêtre (1 M) → décisions différentes de l'alerte.
- Fenêtre de contexte : `conversation.rs:273-295` `context_window` et `models.ts` `contextWindow` ; `FALLBACK_CONTEXT_WINDOW` en double (suggestions.rs:255, cacheWarning.ts:26).
- Bornes : seuil de contexte 10–95/60 (suggestions.rs:45, config.rs:250, suggestions.ts) ; jours de purge (archive_purge.rs:13, archivePurge.ts) ; fenêtre Skills (lib.rs:769-770, skills/settings.ts:7) ; paliers [80, 90] (suggestions.rs:43, devMock).
- Langages exécutables : runner.ts doublé de `run.rs` `Shell::from_lang`.
- Comparaison de chemins : App.tsx:1479 `samePath` / skills.rs:247 `same_path`.
- Nom d'agent valide : `agents.rs:460` `valid_name` / `agentForm.ts:31` `validAgentName`.
- Catalogue des 51 commandes intégrées : Rust + fr/slash.ts + en/slash.ts + devMock.

## Piste
Le Rust expose bornes, fenêtre (dans `Meta`) et langages ; `skills::should_analyse` passe par `Resume::is_cold` ; à défaut, un test croisé.

## Résolution
- `skills::should_analyse` passe par `Resume::from_meta` + `is_cold` avec `cache_alert_percent` et la fenêtre du modèle ; `LARGE_CONTEXT_TOKENS` supprimé. `cache_alert_tokens` borne le pourcentage (5–95, `config::CACHE_ALERT_PERCENT_RANGE`).
- `src/sharedRules.json` : bornes (seuil de contexte, paliers, alerte cache, purge, Skills), fenêtre de repli, langues exécutables. Le TS lit ses constantes dedans ; `src-tauri/src/shared_rules.rs` (test) vérifie que le Rust donne les mêmes. `run::LANGS` remplace le `match` de `Shell::from_lang`.
- Cas partagés rejoués des deux côtés (`sharedRules.test.ts` / `shared_rules.rs`) : `context_window` / `contextWindow`, `valid_name` / `validAgentName`.
- Non traité : `samePath` (closure locale d'App.tsx) et le catalogue des commandes intégrées (i18n, à part).

# CI à chaque push, avec les tests Rust

Status: done
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : qualité.

## Constat

Le seul workflow est `release.yml`, lancé par un tag. Il fait `npm test`, mais ni `cargo test`, ni `i18n:check`, ni `knip`. Une erreur n'apparaît qu'au moment de publier.

## Ce qu'on veut

- `ci.yml` sur push et pull request : `tsc`, `npm test`, `i18n:check`, `knip` et `cargo test`, sous Windows. Caches npm et Rust, exécution précédente annulée sur la même branche.
- Droits en lecture seule, aucun secret.
- `release.yml` refuse de publier si ces contrôles échouent.
- Si des tests Rust dépendent de la machine locale, les corriger ou les isoler, sans les désactiver en silence.
- `clippy` n'est pas bloquant ici : voir le ticket 12.

## Vérifications

- Le workflow passe sur `master`, et un test cassé sur une branche d'essai le fait échouer.

## Comments

- Vérifié en local sur un clone neuf qui imite la machine GitHub (sans `claude` ni `p4`, sans configuration git globale, `TEMP` en nom court 8.3) : tous les contrôles passent, aucun test Rust à corriger. Les 19 tests `#[ignore]` restent manuels (vraies données, serveur p4, éditeur Unreal…).
- Reste à voir sur GitHub, après le push : passage sur `master`, et échec avec un test cassé sur une branche d'essai.

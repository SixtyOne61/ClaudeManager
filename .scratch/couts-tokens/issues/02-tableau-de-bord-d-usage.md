# Tableau de bord d'usage

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Commande Tauri `usage_report(from, to)` : parcourt les `.jsonl` (archives comprises) modifiés dans la période, additionne `usage` par réponse (dédoublonnée par `message.id`, sous-agents compris et distingués), par jour, projet, conversation et modèle : entrée, cache écrit, cache lu, sortie. Calcul parallèle et mis en cache comme `scanner.rs` (par mtime + taille).
- Vue **Usage** (accessible depuis le bas de la barre latérale, à côté des limites) :
  - période : 7 jours / 30 jours ;
  - barres par jour (jetons « relus sans cache » = entrée + cache écrit, vs cache lu, vs sortie) ;
  - taux de cache (lu / (lu + écrit + entrée)) ;
  - classement des 10 conversations les plus coûteuses (clic → ouvre la conversation), par projet et par modèle.
- Équivalent indicatif au tarif API, désactivable (tableau des tarifs dans le code, daté, facile à mettre à jour).
- Pas de bibliothèque de graphiques lourde : SVG à la main.

## Vérifications

- Tests Rust (dédoublonnage, sous-agents, période). `cargo test`, `npm run build`, `npm run i18n:check`, `devMock.ts` avec des données d'usage.

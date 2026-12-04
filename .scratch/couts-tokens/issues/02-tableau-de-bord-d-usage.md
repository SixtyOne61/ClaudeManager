# Tableau de bord d'usage

Status: resolved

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

## Comments

Implémenté :

- **Backend** : nouveau module `usage.rs` et commande `usage_report(from, to, offsetMin)` (`offsetMin` : fuseau local, pour ranger par jour). Parcourt les `.jsonl` modifiés depuis le début de la période, archives comprises, et les sous-agents (`<conversation>/subagents/*.jsonl`, plus les lignes `isSidechain` des anciens fichiers), comptés avec leur conversation et distingués (`subagents`). Une réponse est comptée une fois par `message.id`, même recopiée dans une autre conversation (le fichier le plus ancien la garde) ; les messages `<synthetic>` sont ignorés. Résultat : jours (entrée, cache écrit, cache lu, sortie) et conversations avec leur détail par modèle. Lecture parallèle (`scanner::parallel_map`, extrait de `Scanner::read_parallel`) et cache en mémoire par fichier (date de modification + taille). Décodage réutilisé de `sessions.rs` (`RawLine`, `AssistantMessage`, `RawUsage` + `output_tokens`, `is_interesting`). Tests : `dedups_by_message_id_counts_subagents_and_keeps_the_period`, `reads_archives_and_skips_old_files`, `local_days_follow_the_offset` ; `real_usage` (ignoré) sur les vraies données : 42 fichiers sur 30 jours en ~0,5 s, ~20 ms avec le cache.
- **Calculs** : `src/usage.ts` (fonctions pures, testées dans `src/__tests__/usage.test.ts`) : tarifs de l'API par préfixe de modèle (`PRICES`, datés `PRICES_DATE`, cache écrit à 1,25 × l'entrée), taux de cache, période des N derniers jours locaux, classements (conversations par équivalent API, projets, modèles).
- **Vue Usage** (`UsageView.tsx`) : bouton « Usage » en bas de la barre latérale, sous les limites. 7 / 30 jours, tuiles (relus sans cache, cache lu, sortie, taux de cache, équivalent API), part des sous-agents, barres empilées par jour en SVG à la main (infobulle détaillée par jour), 10 conversations les plus coûteuses (clic → ouvre la conversation), par projet, par modèle. L'équivalent API se coupe par un bouton de la vue (gardé dans `localStorage`, comme la période).
- **devMock** : `usage_report` fictif (Opus, sous-agents Haiku sur « Moteur de règles », cache bas sur « Refonte de la page d'accueil »).

Vérifié : `cargo test`, `npx vitest run`, `npm run build`, `npm run i18n:check` ; rendu de la vue dans le navigateur avec le devMock (7 et 30 jours, clic sur une conversation).

Non vérifié : rendu dans l'app Tauri elle-même ; tarifs des modèles futurs (un modèle absent du tableau n'a pas d'équivalent) ; cache écrit 1 h compté au tarif 5 min (l'équivalent est donc un peu sous-estimé quand Claude Code écrit en cache pour une heure).

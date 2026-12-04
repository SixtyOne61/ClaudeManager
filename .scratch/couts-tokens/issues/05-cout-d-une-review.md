# Coût d'une review

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Pendant et après une review, afficher dans le bandeau de review (`ReviewBanner`) et la fenêtre de diff les jetons consommés par le reviewer et par l'auteur depuis `/pair-review` (somme des `usage` après la ligne de lancement), avec le nombre d'itérations.
- Dans les réglages du module Review, rappeler à côté du choix du modèle du reviewer qu'Opus coûte plus cher (texte court).

## Vérifications

- Test Rust de la somme depuis une ligne ; `cargo test`, `npm run build`, `npm run i18n:check`.

## Comments

Implémenté :

- **Backend** : `UsageCache::tokens_since(jsonl, from_ms)` dans `usage.rs` (réutilise `read_replies` et le cache par fichier : somme des `usage` des réponses écrites à partir de `from_ms`, une fois par `message.id`, sous-agents compris). Commande `review_cost(authorId)` (`review/mod.rs`) : jetons du reviewer et de l'auteur depuis `started_at` de la review (le lancement de `/pair-review`, qui n'écrit pas de ligne dans le `.jsonl`), et itérations = passages du reviewer dans la boucle en cours ou la dernière (`iteration + 1`, 0 s'il n'a pas répondu). Test : `tokens_since_a_line_counts_later_replies_once`.
- **Interface** : `src/modules/review/ReviewCost.tsx` (`useReviewCost`, relu à chaque changement de la review et toutes les 15 s pendant la boucle) ; « Coût : reviewer 120 k · auteur 340 k jetons · 2 itérations » dans le `ReviewBanner` (boucle et relecture) et l'en-tête de la fenêtre de diff, infobulle détaillée (entrée, cache écrit, cache lu, sortie). Réglages Review : rappel sous le modèle du reviewer qu'Opus coûte plus cher. Textes FR et EN.

Vérifié : `cargo test`, `npx vitest run`, `npm run build`, `npm run i18n:check`.

Non vérifié : rendu à l'écran (pas de review dans `devMock.ts`, serveur de dev occupé par une autre session) et sur une vraie review dans l'app Tauri. Après « Repasser par le reviewer », les jetons restent cumulés depuis le premier lancement mais les itérations repartent de la nouvelle boucle.

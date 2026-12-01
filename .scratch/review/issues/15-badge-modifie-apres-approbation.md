# Fenêtre de diff : signaler ce qui a changé après l'approbation du reviewer

Status: resolved

## Pourquoi

Sur `approved` avec des remarques non bloquantes, l'auteur les traite une fois, sans nouveau passage du reviewer (`runLoop`, `src/modules/review/loop.ts`). Ces dernières modifications ne sont donc jamais relues par l'IA. L'humain les voit dans la fenêtre de diff, mais rien ne lui dit où regarder.

Décision : on ne relance pas le reviewer. On signale les fichiers concernés dans la fenêtre de diff.

## Ce qu'on veut

- **Instantané :** au moment du verdict `approved`, le backend enregistre l'instantané du diff relu (le `diff-{n}.diff` envoyé au reviewer). Son numéro est stocké dans la review, par exemple `approvedSnapshot`.
- **Comparaison :** quand la fenêtre de diff s'ouvre ou se rafraîchit, chaque fichier dont le diff actuel diffère de celui de l'instantané approuvé est marqué « modifié après la review IA ». Cette comparaison par fichier pourra réutiliser le découpage du ticket 11.
- **Affichage (`ReviewWindow.tsx`) :**
  - un badge sur ces fichiers dans la liste de gauche ;
  - en haut de la fenêtre, un rappel « N fichiers modifiés après l'approbation du reviewer ».
  - Textes dans `src/i18n/fr/review.ts`.
- **Effacement :** le badge disparaît si le reviewer repasse (« Repasser par le reviewer »), car l'instantané approuvé est alors remplacé.
- **Au passage :** corriger l'en-tête de `src/modules/review/loop.ts`, qui parle encore de `/review` au lieu de `/pair-review`.

## Vérifications

- Test Rust : approuvé, puis un fichier modifié par l'auteur → seul ce fichier est marqué.
- `cargo test`, `npm run build`, `npm run i18n:check`.

## Comments

- Les instantanés sont maintenant numérotés par un compteur de la review (`Review::snapshot`) au lieu du numéro d'itération : « Repasser par le reviewer » n'écrase plus `diff-1.diff`. `approvedSnapshot` pointe vers l'instantané relu au moment du verdict `approved`.

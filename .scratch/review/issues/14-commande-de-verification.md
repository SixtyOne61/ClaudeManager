# Commande de vérification par projet, donnée au reviewer

Status: resolved

## Pourquoi

Le reviewer n'a ni shell ni PowerShell, et c'est voulu. Mais une review par LLM qui ne voit ni le build ni les tests juge à l'aveugle. Dans l'esprit de la spec (le logiciel fait tout ce qui n'a pas besoin de l'IA), c'est l'**app** qui lance une commande de vérification et donne son résultat au reviewer. Un échec réel de test vaut mieux que dix remarques spéculatives.

## Ce qu'on veut

- **Réglage :**
  - dans l'onglet Review, pour le projet choisi : un champ « Commande de vérification » (par exemple `cargo test`, `npm run check`), vide par défaut ;
  - stockage : `modules.review.projects.<clé>.checkCommand` (`ReviewProjectSettings`) ;
  - textes dans `src/i18n/fr/review.ts`.
- **Exécution :**
  - quand : avant chaque message au reviewer (premier passage, suites, « Repasser par le reviewer ») ;
  - où : dans le dossier de la conversation de l'auteur (`cwd`) ;
  - comment : par le shell de l'utilisateur, en réutilisant ce qui existe dans `shell_env.rs` / `run.rs` si c'est adapté ;
  - délai maximal : 10 minutes. Au-delà, le processus est arrêté et le résultat noté « délai dépassé ».
  - Pendant l'exécution, le bandeau de review affiche « Vérification… ».
- **Message au reviewer :**
  - **succès** : une ligne « Vérification `<commande>` : OK » ;
  - **échec** : code de sortie, puis la **fin** de la sortie (stdout et stderr), coupée à environ 8 000 caractères, dans un bloc de code.
  - Consigne au reviewer : un échec de vérification lié au changement est `blocking`.
- **Sans commande :** rien ne change.
- **Interrompre** la boucle pendant la vérification arrête le processus.
- **Spec :** ajouter le réglage (« Module Review : réglages ») et l'étape (« Boucle automatique »).

## Vérifications

- Tests Rust de la mise en forme du résultat : succès, échec avec sortie longue coupée par la fin, délai dépassé.
- Contrôle à la main : une commande qui échoue (`exit 1`) apparaît chez le reviewer.
- `cargo test`, `npm run build`, `npm run i18n:check`.

## Comments

- Exécution dans `src-tauri/src/review/check.rs` : `run.rs` ouvre une fenêtre de terminal sans capturer la sortie, il n'était pas adapté. La commande passe par `cmd /C` (Windows, sans fenêtre) ou `sh -c`, et l'arbre de processus est arrêté (`taskkill /T /F`, ou le groupe de processus) au délai ou sur « Interrompre » (`review_cancel_check`).
- Contrôle à la main (commande `exit 1` visible chez le reviewer) : **reste à faire**.

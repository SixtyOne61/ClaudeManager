# Coût d'une review

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Pendant et après une review, afficher dans le bandeau de review (`ReviewBanner`) et la fenêtre de diff les jetons consommés par le reviewer et par l'auteur depuis `/pair-review` (somme des `usage` après la ligne de lancement), avec le nombre d'itérations.
- Dans les réglages du module Review, rappeler à côté du choix du modèle du reviewer qu'Opus coûte plus cher (texte court).

## Vérifications

- Test Rust de la somme depuis une ligne ; `cargo test`, `npm run build`, `npm run i18n:check`.

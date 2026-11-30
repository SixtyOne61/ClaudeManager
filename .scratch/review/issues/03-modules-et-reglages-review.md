# Onglet Modules et réglages du module Review

Status: ready-for-agent

## Ce qu'on veut

La notion de module dans l'app, avec le module Review comme premier module et ses réglages.

## Comportement attendu

- Un onglet **Modules** dans `SettingsDialog`, avec l'option Review.
- Un onglet **Review**, visible seulement si le module est activé. Il contient :
  - le pitch de base (avec « Rétablir le défaut ») ;
  - le nombre maximum d'itérations (3) ;
  - le modèle du reviewer ;
  - un sélecteur de projet, puis l'ajout de pitch et la surcharge du modèle pour ce projet.
- **Stockage** : `Config.modules.review = { enabled, basePitch, maxIterations, model, projects: {<clé>: {pitchAddition, model}} }`.
  - Le pitch de base par défaut est intégré à l'app.
  - Désactiver le module conserve les données.
- Les textes sont en français dans `src/i18n/fr/`.

## Vérifications

- Tests Rust des valeurs par défaut et de la lecture d'une ancienne config (sans `modules`).

# Onglet Modules et réglages du module Review

Status: resolved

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

## Comments

Fait :
- **Backend** : `src-tauri/src/review/mod.rs` (`ReviewSettings`, `Modules`, `DEFAULT_PITCH`, `pitch_for` et `model_for`, 2 tests) et la commande `review_default_pitch`. La config passe en version 6 (`modules`, `ProjectPrefs.vcs`).
- **Interface** :
  - `src/modules/index.ts` : registre des modules ;
  - `src/modules/review/settings.ts` : lecture et modification des réglages ;
  - `src/modules/review/ReviewSettings.tsx` : le panneau Review ;
  - `src/i18n/fr/review.ts` : les textes.
- **Onglets** : « Modules » s'ajoute aux réglages, et l'onglet « Review » n'apparaît que si le module est activé.
- **Module désactivé par défaut**, pour ne pas masquer d'office la commande `/review` de Claude Code.
- **Ajout au panneau de projet** : le choix du gestionnaire de versions (détection automatique, git, Perforce ou aucune), avec ce qui a été détecté et un bouton « Redétecter ». C'est un réglage du cœur de l'app, placé ici faute d'écran de réglages par projet.

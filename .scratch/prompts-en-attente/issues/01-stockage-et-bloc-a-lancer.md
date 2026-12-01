# Stockage des futurs prompts et bloc « À lancer »

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- **Rust** : champ `pending_prompts: Vec<PendingPrompt>` dans `ProjectPrefs` (`src-tauri/src/config.rs`), `#[serde(default)]`. `PendingPrompt { id: String, text: String }`. Pas de changement de `CONFIG_VERSION`.
- **TS** : types correspondants dans `src/api.ts` (`ProjectPrefs.pendingPrompts`).
- **Suppression avec le projet** : quand un projet sort de la liste des projets (plus de dossier sous `~/.claude/projects`), ses `pending_prompts` sont vidés. Ne pas vider si le scan a échoué. Un projet seulement `exists = false` garde ses prompts.
- **Bloc « À lancer »** en haut de `ProjectView` :
  - repliable ; réduit au bouton « + » quand la liste est vide ;
  - élément = première ligne du texte + poubelle (le bouton « Lancer » vient dans l'issue 02) ;
  - ajout par « + » : zone multi-lignes, Ctrl+Entrée valide, Échap annule, nouvel élément en bas ; texte vide ou blanc refusé ;
  - modification sur place au clic sur le texte (mêmes raccourcis) ;
  - suppression sans confirmation ;
  - réordonnancement par glisser-déposer.
- Textes dans une nouvelle zone `src/i18n/fr/pendingPrompts.ts`, ajoutée dans `src/i18n/fr.ts`.

## Vérifications

- Test Rust : une config sans `pending_prompts` se charge (liste vide) ; aller-retour sérialisation.
- `cargo test`, `npm run build`, `npm run i18n:check`.
- À la main : ajouter, modifier, réordonner, supprimer ; redémarrer l'app, la liste est conservée.

## Comments
- Fait : `PendingPrompt` et `ProjectPrefs.pending_prompts` (`config.rs`, absent du JSON quand la liste est vide), `prune_pending_prompts` appelée par `scan` (`lib.rs`), fonctions pures dans `src/pendingPrompts.ts`, bloc `src/components/PendingPrompts.tsx` dans `ProjectView`, textes dans `src/i18n/fr/pendingPrompts.ts`.
- Un projet archivé garde ses prompts même s'il n'est plus listé ; sans dossier `~/.claude/projects`, rien n'est vidé.
- Test Rust `pending_prompts_default_roundtrip_and_prune` ; `cargo test`, `tsc`, `vite build`, `i18n:check` passent.
- Contrôle à la main (ajouter, modifier, réordonner, supprimer, redémarrer) : **reste à faire**.

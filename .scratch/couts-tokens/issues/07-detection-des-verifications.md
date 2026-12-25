# Détection automatique des vérifications d'un projet

Status: ready-for-agent
Blocked by: 06

Spec : [../spec.md](../spec.md), section « Vérifications lancées par l'app »

## Ce qu'on veut

L'app propose elle-même la liste des vérifications du ticket 06, sans appel à un modèle, à partir de deux sources.

- **Fichiers du projet** (racine et sous-dossiers proches, hors `node_modules`, `target`, etc.) :
  - `package.json` : scripts de vérification (`test`, `build`, `check`, `lint`, `typecheck`, `i18n:check`, `knip`…), avec le gestionnaire de paquets déduit du fichier de verrouillage ;
  - `Cargo.toml` : `cargo test`, dans son dossier ;
  - `pyproject.toml`, `go.mod`, `Makefile` : commandes de test usuelles, seulement si le projet les déclare.
- **Conversations passées** du projet : commandes de vérification que Claude a vraiment lancées (outils Bash et PowerShell des `.jsonl` récents), avec leur dossier et leurs options. Normaliser (`cd … &&`, redirections, `| tail`), regrouper, compter. Une commande vue dans plusieurs conversations passe avant celle déduite d'un fichier.
- **Jamais proposées** : commandes qui ne se terminent pas (`dev`, `watch`, `serve`), qui publient, déploient, suppriment, installent ou touchent à la gestion de versions. En cas de doute, ne pas proposer. Un test filtré sur un seul fichier n'est pas une vérification de projet.
- **Motifs de fichiers** déduits du type de projet : `.ts`/`.tsx` pour les scripts npm, `.rs` et `Cargo.toml` pour cargo. Modifiables.
- **Une seule validation** : au premier tour qui modifie du code dans un projet sans réglage, un bandeau 💡 « J'ai trouvé 3 vérifications, les lancer après chaque modification ? » montre les commandes exactes, avec une case par commande. « Activer » valide et allume le réglage ; « Ignorer » ne le repropose plus pour ce projet.
- **Rien n'est lancé avant validation** : ouvrir un dépôt téléchargé ne doit pas exécuter ses scripts.

## Pistes

- Nouvelle règle du moteur de suggestions (`suggestions.rs`, `src/suggestions.ts`), coupable dans les réglages. « Ignorer » y vaut par conversation : ici il doit valoir pour le projet.
- Lecture des `.jsonl` : `jsonl::Lines`, `scanner::parallel_map` et un cache par date et taille, comme `usage.rs`.

## Vérifications

- Tests Rust : chaque type de projet, normalisation et regroupement des commandes, commandes exclues, ordre des sources, `.jsonl` incomplet toléré.
- Sur ce dépôt, la détection propose au moins `npm test` (ou `npx vitest run`), `npm run build` et `cargo test` dans `src-tauri`, sans doublon entre les deux sources.
- `cargo test`, `npm test`, `npm run build`, `npm run i18n:check`, `devMock.ts` avec le bandeau.

# Gestion de versions : extraire la version « avant » d'un fichier

Status: done

## Pourquoi

Voir [spec](../spec.md), « Fichier avant ». L'outil externe compare deux fichiers ; la version de base doit venir du gestionnaire de versions, sans toucher au workspace.

## Ce qu'on veut

- Dans `src-tauri/src/vcs/` : `base_file(repo, rel_path, dest_dir) -> Result<PathBuf, String>`.
  - **p4** (`p4.rs`) : `p4 print -q -o <dest>/<nom>#<have>.<ext> <fichier>#have` ; la révision `have` vient de `p4 fstat` (`haveRev`).
  - **git** (`git.rs`) : `git show <base>:<chemin>` écrit en binaire dans `<dest>/<nom>#<sha court>.<ext>`, avec `<base>` = `git::base` (la même base que le diff de la review).
  - **aucun** : erreur claire.
- `dest_dir` = `%TEMP%\claude-manager\diff\<conversation>\` (créé au besoin). Le fichier est réécrit à chaque appel.
- Fichier ajouté ou supprimé : erreur (l'appelant ne le propose pas).

## Vérifications

- Test git sur dépôt temporaire (comme les tests existants de `git.rs`) : un fichier binaire modifié donne exactement les octets de la base, nom avec `#`.
- Test p4 en `#[ignore]`/live comme `p4_live`, si un serveur est dispo.
- `cargo test`.

## Comments

- Fait : `vcs::base_file(repo, rel_path, dest_dir) -> Result<PathBuf, String>` (mod.rs), avec `git::base_file` et `p4::base_file`. Fichier produit : `<dest_dir>/<nom>#<rev>.<ext>` (`<nom>#<rev>` sans extension) ; `dest_dir` créé au besoin, fichier réécrit à chaque appel.
- git : base = `git::base`, sha = `rev-parse --short`, contenu par `git cat-file --filters <base>:<chemin>` en octets (= `git show`, plus les filtres LFS / fins de ligne, pour comparer avec le fichier du disque). Absent de la base ou du disque : `vcs.noBaseFile`.
- p4 : `p4 fstat -T haveRev,action`, puis `p4 print -q -o <dest>/<nom>#<have>.<ext> <local>#have`. Vérifié sur le serveur Powerz : `#` dans `-o` est accepté tel quel. p4 écrit le fichier en lecture seule : on retire l'attribut (avant et après) pour pouvoir le réécrire et le supprimer. Pas de `haveRev`, ou action add/delete : `vcs.noBaseFile`.
- Aucun gestionnaire : `vcs.noVcs`. Écriture impossible : `vcs.writeFailed` ({detail}).
- À faire ailleurs : traductions des clés `error.vcs.noVcs`, `error.vcs.noBaseFile` ({path}), `error.vcs.writeFailed` ({detail}) dans `src/i18n/fr/errors.ts`.
- Tests : `git::tests::base_file_writes_base_bytes`, `vcs::tests::base_file_names_and_no_vcs`, `p4::tests::p4_live_base_file` (`#[ignore]`, passé sur le workspace Powerz). `cargo test` : 237 ok.

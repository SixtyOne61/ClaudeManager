# Fenêtre de review : bouton « Ouvrir le diff » et lancement de l'outil

Status: done
Blocked by: 01, 02

## Pourquoi

Voir [spec](../spec.md), « Bouton et lancement ».

## Ce qu'on veut

- Commande Tauri `vcs_open_external_diff(path, session_id, file)` :
  - trouve l'outil (`tool_for`), extrait la version « avant » (`base_file`), fichier « après » = chemin absolu dans le workspace ;
  - lance `expand(command, old, new)` par le shell (`cmd /C` sans fenêtre / `sh -c`, comme `review/check.rs`), dans la racine du projet, détaché ;
  - attend au plus ~5 s : si le processus s'est terminé avec un code non nul (ou n'a pas pu démarrer), renvoie une erreur avec le code et la sortie brute ; sinon renvoie OK et le laisse vivre (sans le tuer ni capturer la suite).
- `src/modules/review/ReviewWindow.tsx` :
  - le bouton « Ouvrir le diff » sur chaque fichier **modifié** qui correspond à un motif, dans la liste et dans l'en-tête de la zone de diff (pour un binaire, à la place de « non comparable ») ;
  - état « Ouverture… » pendant l'appel ; erreur affichée telle quelle.
- Le front connaît les motifs via les préférences du projet (ou un booléen `externalDiff` ajouté à `FileDiff`, au choix de l'implémentation — le plus simple).
- Textes i18n.

## Vérifications

- Test Rust du lancement : une commande qui échoue tout de suite (`exit 3`) donne l'erreur ; une commande longue (`ping -n 10 127.0.0.1`) donne OK sans attendre sa fin.
- Contrôle à la main sur Powerz : un BP modifié dans une changelist ouvre la fenêtre de diff Unreal avec l'étiquette `#rev`. **Reste à faire par l'utilisateur.**
- `cargo test`, `npm run build`, `npm run i18n:check`.

## Comments

- Fait. `vcs/external.rs` : `open(tools, repo, project_dir, session_id, file)` (`tool_for` → `base_file` vers `conversation_dir(session_id)` → fichier « après » = `repo.root` + chemin, séparateurs natifs → `expand`) et `launch(command, cwd, wait)`. Commande Tauri `vcs_open_external_diff(path, session_id, file)` dans `vcs::commands`, enregistrée dans `lib.rs`. Le front passe l'`authorId` de la review (dossier vidé par `review_approve`).
- Lancement : `cmd /S /C "<commande>"` avec `CREATE_NO_WINDOW` (le `/S` garde les guillemets d'une commande qui commence par `"C:\…\UnrealEditor.exe"` ; `check.rs` n'a pas ce `/S`, non modifié) / `sh -c` dans un groupe de processus à part ; cwd = dossier du projet. Sortie lue dans des fils jusqu'à la fermeture des tuyaux (64 Kio gardés, le reste jeté : jamais de tuyau plein) ; un fil fait le `wait` (pas de zombie). Surveillance `START_WAIT` = 5 s : code non nul → `vcs.diffToolFailed` {code, detail} ; échec de démarrage → `vcs.launchFailed` ; sinon Ok, processus jamais tué.
- Préférences : `project_pref` factorise la résolution projet → projet parent (worktree), utilisée par `forced` et `diff_tools`. `FileDiff.external_diff` (`externalDiff`) calculé dans `vcs_files` (fichier `modified` + `tool_for`) : pas de glob côté TS. Le motif porte sur le chemin relatif à la racine du dépôt (= dossier du projet en p4).
- Front : `OpenDiffButton` dans la liste (ligne `review-file-row` : le bouton n'est pas imbriqué dans celui du fichier) et dans l'en-tête du fichier ; « Ouverture… » avec spinner pendant l'appel ; erreur dans la bannière (`white-space: pre-wrap`). Binaire avec outil : texte `binaryExternalHelp` au lieu de `binaryHelp`. Wrapper `api.vcsOpenExternalDiff`.
- i18n : `review.window.openDiff`, `openDiffTitle`, `openingDiff`, `binaryExternalHelp` ; `error.vcs.noVcs`, `noBaseFile`, `writeFailed` (ticket 02), `noDiffTool`, `diffToolFailed`.
- Tests : `launch_failing_tool_gives_code_and_output` (`exit 3`), `launch_does_not_wait_for_a_long_tool` (`ping -n 10`, délai 800 ms, rend la main en moins de 4 s), `launch_keeps_quotes_of_a_quoted_program` (Windows, programme entre guillemets dans un dossier avec espace), `open_needs_a_matching_tool`. `cargo test` : 241 ok, aucun avertissement ; `npm run build` et `npm run i18n:check` ok.
- Reste à faire par l'utilisateur : contrôle à la main sur Powerz (BP modifié dans une changelist → fenêtre de diff Unreal avec `#rev`).

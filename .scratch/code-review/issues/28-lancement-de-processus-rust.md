# Lancement de processus, shell et recherche de Git Bash écrits plusieurs fois

Status: needs-triage
Catégorie: redondance — Gravité: moyenne — CONFIRMÉ
Lignes supprimables: ~80

## Constat
- `vcs/mod.rs:126-158` `run` et `vcs/git.rs:187-206` `git_bytes` (copie qui rend des octets, sans `PWD`).
- `vcs/external.rs:51-105` `launch` et `review/check.rs:83-146` `run` : même lecture des tuyaux (fils lecteurs, canal `done`, `READER_GRACE`) ; check.rs accumule la sortie sans limite (external s'arrête à 64 Ko).
- Deux `shell()` incompatibles (external `/S /C "…"`, check `/C …`) → bug du ticket 18.
- `CREATE_NO_WINDOW` + bloc `#[cfg(windows)]` répétés ~7 fois (mod.rs, git.rs, external.rs, check.rs ×2, languages.rs, limits.rs ; actions.rs:25 existe déjà).
- Recherche de Git Bash : `limits.rs:169-193` (respecte `CLAUDE_CODE_GIT_BASH_PATH`, `%LOCALAPPDATA%\Git`) et `run.rs:127-178` (`ProgramFiles(x86)`, `mingw64`) — une machine peut trouver bash pour la ligne d'état et pas pour ▶.

## Piste
Module `process` : `run` en octets (+ variante texte), `shell()`, `no_window()`, lecteur borné partagé ; une seule `find_bash` réunissant tous les emplacements.

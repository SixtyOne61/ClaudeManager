# Diffs vides envoyés au reviewer si git est configuré avec mnemonicPrefix / noprefix

Status: needs-triage
Catégorie: bug — Gravité: moyenne — CONFIRMÉ (vérifié)
Lignes supprimables: 0

## Constat
`src-tauri/src/vcs/git.rs:96-101` lance `git diff <base>` sans forcer les préfixes ; `split_diff` (l.156) ne reconnaît que `diff --git a/`. `git()` (l.34) n'ajoute que `-c core.quotepath=false`.

## Scénario
`diff.mnemonicPrefix=true` → en-têtes `diff --git c/x w/x` ; `diff.noprefix=true` → `diff --git x x`. Aucun morceau reconnu : chaque fichier reçoit un diff sans bloc `@@`, le reviewer relit du vide sans erreur.

## Piste
Ajouter `--src-prefix=a/ --dst-prefix=b/` aux commandes `diff` (ou `-c diff.noprefix=false -c diff.mnemonicPrefix=false` dans `git()` et `git_bytes()`).

# p4 diff / reconcile : liste de fichiers sur la ligne de commande (limite Windows 32 767)

Status: needs-triage
Catégorie: bug — Gravité: moyenne — PLAUSIBLE
Lignes supprimables: 0

## Constat
`src-tauri/src/vcs/p4.rs:152-154` (`p4 diff -du <fichiers…>`) et `256-258` (`p4 reconcile -c <cl> <fichiers…>`). `local_paths` passe déjà par `-x -`.

## Scénario
Changelist Unreal de quelques centaines de fichiers aux chemins longs → `vcs.launchFailed`, la review ou la fenêtre de diff ne s'ouvre pas.

## Piste
`p4 -x - diff -du` avec la liste sur stdin ; idem pour `reconcile`.

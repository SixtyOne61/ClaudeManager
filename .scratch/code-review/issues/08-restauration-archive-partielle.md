# Restauration d'archive : état incohérent en cas d'échec partiel, hub non détaché

Status: needs-triage
Catégorie: bug — Gravité: moyenne — CONFIRMÉ (restore), PLAUSIBLE (hub)
Lignes supprimables: 0

## Constat
1. `src-tauri/src/actions.rs:366-384` `restore` déplace le `.jsonl` puis le dossier compagnon ; si le second échoue, il renvoie `Err` sans remettre le `.jsonl` (contrairement à `archive`, l.355-357). Les appelants gardent l'entrée dans `cfg.archives` : la conversation est à la fois visible et archivée ; toute nouvelle restauration échoue (`archiveFileMissing`).
2. `restore_project` (lib.rs:597-606) ne détache pas les conversations de leur hub archivé (contrairement à `restore_archive` et `hub_restore_inner`) et n'émet pas `emit_suggestions`. Ensuite `archive_purge::forget_expired_containers` peut **supprimer le hub** dont les conversations sont actives.

## Piste
Annuler le déplacement du `.jsonl` en cas d'échec (ou le considérer restauré et signaler le dossier). Une seule fonction `restore_ids(cfg, ids)` qui détache des deux côtés (voir ticket 33).

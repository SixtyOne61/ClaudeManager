# Petits utilitaires Rust recopiés (avec des règles qui divergent)

Status: needs-triage
Catégorie: redondance — Gravité: basse — CONFIRMÉ
Lignes supprimables: ~90

## Constat
- **Écriture atomique ×5** avec 3 règles différentes : `config.rs:628` (`.tmp` fixe + `sync_all`), `activity.rs:339` (`.tmp-<pid>`, sans fsync), à la main dans `chantier_queue.rs:29-35` et `languages.rs:115-120`, non atomique dans `project_settings.rs:50`.
- `now_ms` : actions.rs:27 et activity.rs:244. `DAY_MS` : skills.rs:30, archive_purge.rs:16.
- `read_json` : commands_list.rs:341, limits.rs:137, mcp.rs:45.
- Dossier Claude localisé de 3 façons : limits.rs:142, mcp.rs:38, lib.rs `claude_dir` ; `list_slash_commands` (lib.rs:312) le refait encore ; `add_project` (lib.rs:434) refait `project_dir`.
- Comparaison de chemins : `commands_list.rs:365` et `skills.rs:247` mettent en minuscules sur tous les OS (faux sur FS sensibles à la casse), `mcp.rs:57` seulement sous Windows.
- Réduction d'espaces ×3 : export.rs:119, search.rs:188, commands_list.rs:217.
- `search.rs:428-455` réécrit le groupe de threads alors que `scanner::parallel_map` existe.
- `str_at` ×2 (conversation.rs:498, messages.rs:74) ; `quote()` ×2 (exchange.rs:186, request.rs:118).
- `pty::session_file_exists` refait `conversation::locate(..).is_some()`.
- Garde « module Chantier activé » ×4 (lib.rs:792, 802, 821, 842) ; `chantier_trash_stray` n'est, lui, pas gardé.
- Front-matter des agents lu par deux parseurs qui ne lisent pas pareil : `commands_list.rs:154` et `review/agents.rs:207-285` (`# commentaire`, blocs `|`, `\"`) → la liste et l'éditeur peuvent voir des noms différents.
- p4 : `<dossier>\...` construit 2 fois (p4.rs:67, 234), relecture JSON à la main (311-320), `open_file` lit la même sortie 3 fois ; `git::head` refait `usable()` ; `changelist::forced_kind` reprend `vcs::project_pref` ; `external::plain_id` est une version laxiste de `validate_session_id`.
- Listage des sous-dossiers de `.scratch` ×2 (chantier.rs:194-203, 217-224).

## Piste
Un module `fsutil` (write_atomic, read_json, same_path, now_ms, DAY_MS) et `paths` (claude_dir, project_dir).

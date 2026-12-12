# Panics par découpage de chaîne au milieu d'un caractère UTF-8

Status: needs-triage
Catégorie: bug — Gravité: moyenne — CONFIRMÉ (export.rs vérifié), PLAUSIBLE (autres)
Lignes supprimables: 0

## Emplacements
- `src-tauri/src/export.rs:137` : `p[..c.len()]` — cwd `C:\Projets\ab`, fichier `C:\Projets\aé\x.ts` → l'octet 13 coupe `é` → panic, l'export Markdown échoue.
- `src-tauri/src/vcs/mod.rs:352` (`relative`) : même motif ; en p4 une CL peut contenir un fichier hors du projet (`D:/ws/Gab` vs `D:/ws/Gaé/x`).
- `src-tauri/src/sessions.rs:475` et `src-tauri/src/usage.rs:321` : `&id[..id.len().min(8)]` sur un nom de `.jsonl` non validé.

## Piste
`p.get(..c.len()).is_some_and(|h| h.eq_ignore_ascii_case(c))` ; `id.chars().take(8).collect()` (comme hubs.rs:227). Une seule fonction `strip_prefix_ci` partagée par export et vcs.

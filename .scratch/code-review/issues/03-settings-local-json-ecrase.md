# settings.local.json du projet écrasé si sa lecture échoue

Status: needs-triage
Catégorie: bug — Gravité: moyenne — CONFIRMÉ (vérifié)
Lignes supprimables: 0

## Constat
`src-tauri/src/project_settings.rs:10-17` `read_local` : le bras `_ => Ok(Map::new())` traite toute erreur (UTF-16, verrou, droits) comme un fichier vide. `update_language` réécrit alors `{ "language": … }` seul, avec un `fs::write` non atomique (l.50).

## Scénario
Fichier écrit en UTF-16 par `>`/`Out-File` de PowerShell 5.1, ou verrouillé par OneDrive / Claude Code au moment où l'utilisateur change la langue du projet → `permissions`, `enabledMcpjsonServers`… perdus.

## Piste
Objet vide seulement sur `NotFound`, erreur sinon ; écrire avec `config::write_atomic`.

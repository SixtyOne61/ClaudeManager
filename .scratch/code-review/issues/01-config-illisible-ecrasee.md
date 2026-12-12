# Une config illisible est remplacée par une config vide, puis écrasée

Status: needs-triage
Catégorie: bug — Gravité: haute — CONFIRMÉ (vérifié)
Lignes supprimables: 0

## Constat
`src-tauri/src/config.rs:523` : `let Ok(text) = fs::read_to_string(path) else { return Config::default() };` traite **toute** erreur de lecture comme « fichier absent ». La copie `config.json.bad-<date>` n'est faite que si le JSON est invalide.

## Scénario
`config.json` réenregistré en ANSI (Set-Content sous PowerShell 5.1) → `read_to_string` échoue (UTF-8 invalide) ; ou fichier verrouillé un instant par un antivirus / OneDrive. L'app démarre sur `Config::default()`, et le premier `save_config` écrase catégories, sections, couleurs, **liste des archives**, hubs, liens de hand off.

## Piste
Défaut seulement sur `ErrorKind::NotFound` ; sinon copie `.bad-<date>` (ou lecture en octets + `from_utf8_lossy`) avant de repartir de zéro.

# claude_cancel ne tue pas node quand Claude Code est installé par npm

Status: needs-triage
Catégorie: bug — Gravité: moyenne — PLAUSIBLE
Lignes supprimables: 0

## Constat
`src-tauri/src/languages.rs:145-149, 178-218` : avec `claude.cmd`, le process lancé est `cmd.exe /d /c claude.cmd …` ; `child.kill()` tue `cmd.exe`, pas `node`, qui garde stdout ouvert → `read_to_string` bloque jusqu'à la fin réelle, le modèle continue de consommer. Sous Unix, pas de `wait()` après `kill()` (zombie). Avec un profil Windows contenant une espace, plus de deux guillemets passés à `cmd /c` → commande cassée.

## Piste
Tuer l'arbre (job object ou `taskkill /T /F /PID`), `wait()` après `kill()`, `/S /C "…"` (voir ticket 28).

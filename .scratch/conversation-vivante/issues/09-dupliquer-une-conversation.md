# Dupliquer une conversation (fork)

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Menu de la conversation : « Dupliquer » ouvre un nouvel onglet avec `claude --resume <id> --fork-session` en **mode interactif** dans le terminal intégré (autorisé par l'ADR 0001, qui n'exclut que `-p`).
- La copie est rangée dans la même section, juste sous l'originale ; son identifiant est connu dès qu'elle apparaît (nouveau `.jsonl`), à détecter comme pour une nouvelle conversation (voir `pty.rs` / `App.tsx`, `--session-id` si combinable avec `--fork-session` : à vérifier avec `claude --help`).
- Titre affiché : « <titre> (copie) » tant que Claude Code n'en donne pas.

## Vérifications

- `cargo test`, `npm run build`, `npm run i18n:check`. Préciser dans le ticket ce qui n'a pu être vérifié sans le vrai `claude`.

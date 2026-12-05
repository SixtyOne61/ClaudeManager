# Dupliquer une conversation (fork)

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Menu de la conversation : « Dupliquer » ouvre un nouvel onglet avec `claude --resume <id> --fork-session` en **mode interactif** dans le terminal intégré (autorisé par l'ADR 0001, qui n'exclut que `-p`).
- La copie est rangée dans la même section, juste sous l'originale ; son identifiant est connu dès qu'elle apparaît (nouveau `.jsonl`), à détecter comme pour une nouvelle conversation (voir `pty.rs` / `App.tsx`, `--session-id` si combinable avec `--fork-session` : à vérifier avec `claude --help`).
- Titre affiché : « <titre> (copie) » tant que Claude Code n'en donne pas.

## Vérifications

- `cargo test`, `npm run build`, `npm run i18n:check`. Préciser dans le ticket ce qui n'a pu être vérifié sans le vrai `claude`.

## Comments

- **Lancement** : `claude --help` (version installée) documente `--fork-session` (« When resuming, create a new session ID… use with --resume or --continue ») et `--session-id <uuid>`, sans dire s'ils se combinent. Choix : `claude --resume <id> --fork-session --session-id <copie>` en mode interactif (`fork_session_args`, pty.rs ; paramètre `fork_of` de `pty_new_session`), pour connaître l'identifiant de la copie dès le départ, exactement comme une nouvelle conversation (provisoire jusqu'à son `.jsonl`, retirée si fermée sans fichier). Une fois le fichier là, une relance fait `--resume <copie>`.
- **Interface** : « Dupliquer » dans le menu contextuel d'une conversation de la barre latérale et d'un onglet (pas pour une conversation encore provisoire), et dans la palette Ctrl+K pour l'onglet affiché. La copie tourne dans le dossier de l'originale (son worktree le cas échéant).
- **Rangement** : même section, juste après l'originale (`putConversationAfter`, sections.ts). À l'affichage (`arrangeCopies`, src/duplicate.ts) la copie suit l'originale ; elle reprend ses dates, donc le tri par date la garde dessous jusqu'à sa propre activité.
- **Titre** : « <titre> (copie) » (EN « (copy) ») tant que le fichier de la copie n'a pas de titre ou reprend celui de l'originale ; un titre différent donné par Claude Code (ai-title, /rename) prend le relais. Les copies ne sont connues que pendant la session de l'app (pas enregistrées) : après un redémarrage, une copie sans titre propre affiche celui de l'originale.
- **Faux backend** : `pty_new_session` avec `forkOf` affiche la commande fork et crée la copie (historique, titre et dates de l'originale) après 600 ms.
- **Vérifié** : `cargo test --offline` (279 ok, dont `builds_fork_args`), `npx vitest run` (165 ok, dont `arrangeCopies` et `putConversationAfter`), `npm run build`, `npm run i18n:check` ; dans le navigateur (serveur de dev déjà lancé, faux backend) : menu de la barre latérale et de l'onglet, palette, copie « Deck builder (copie) » juste sous l'originale avec l'historique copié.
- **Non vérifié sans le vrai `claude`** : que `--session-id` soit accepté avec `--resume … --fork-session` en mode interactif (si Claude Code le refuse, la copie ne démarre pas et il faudra détecter le nouveau `.jsonl` à la place) ; à quel moment Claude Code écrit le fichier de la copie (au lancement ou au premier message) ; si les dates et le titre (ai-title, custom-title) de l'originale sont recopiés dans ce fichier.

# La fin de l'ancien terminal peut être attribuée au nouveau

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : bug. Gravité : basse (course peu probable, pas reproduite).

## Constat

`read_loop` envoie toujours `Exit` (`src-tauri/src/pty.rs:636`), et `dispatch` (`src/pty.ts:93`) ne connaît que la clé de la conversation. Onglet mis en veille puis réaffiché aussitôt : si la fin de l'ancien `claude` arrive après le lancement du nouveau, l'onglet affiche « terminé » et `isTerminalRunning` devient faux alors que `claude` tourne.

## Ce qu'on veut

- La fin reçue d'un canal remplacé est ignorée (par exemple en retenant le dernier canal de chaque clé dans `outputChannel`).
- Le rattachement à un terminal déjà ouvert, le relancement et plusieurs fenêtres marchent comme avant.

## Vérifications

- Tests TS : `Exit` de l'ancien canal après un nouveau lancement → ignoré ; `Exit` du canal actuel → pris en compte.

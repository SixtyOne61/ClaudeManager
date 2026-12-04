# Sortie des terminaux par `ipc::Channel`

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Remplacer `app.emit(EVT_OUTPUT, …)` (`pty.rs`, `read_loop`) par un `tauri::ipc::Channel` par terminal, passé à la création / au rattachement du terminal (`src/pty.ts`).
- Un terminal peut être rattaché plusieurs fois (onglet fermé puis rouvert, terminal sans affichage pendant une analyse, pied de conversation qui lit le mode, `watchPtyOutput`) : le côté TS garde un seul canal par clé et redistribue aux abonnés, comme aujourd'hui.
- `pty-exit` peut rester un évènement.
- Option : ajouter `@xterm/addon-webgl` (repli sur le rendu DOM si WebGL indisponible).

## Vérifications

- `cargo test`, `npm run build`. Vérifier à la main dans `npm run tauri dev` : ouvrir 5 conversations, l'affichage et la saisie marchent, le mode et la boîte de confirmation sont toujours lus. Le faux terminal de `devMock.ts` reste fonctionnel.

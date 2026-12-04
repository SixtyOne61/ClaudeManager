# Sortie des terminaux par `ipc::Channel`

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Remplacer `app.emit(EVT_OUTPUT, …)` (`pty.rs`, `read_loop`) par un `tauri::ipc::Channel` par terminal, passé à la création / au rattachement du terminal (`src/pty.ts`).
- Un terminal peut être rattaché plusieurs fois (onglet fermé puis rouvert, terminal sans affichage pendant une analyse, pied de conversation qui lit le mode, `watchPtyOutput`) : le côté TS garde un seul canal par clé et redistribue aux abonnés, comme aujourd'hui.
- `pty-exit` peut rester un évènement.
- Option : ajouter `@xterm/addon-webgl` (repli sur le rendu DOM si WebGL indisponible).

## Vérifications

- `cargo test`, `npm run build`. Vérifier à la main dans `npm run tauri dev` : ouvrir 5 conversations, l'affichage et la saisie marchent, le mode et la boîte de confirmation sont toujours lus. Le faux terminal de `devMock.ts` reste fonctionnel.

## Comments

Fait. La sortie de chaque terminal passe par un `tauri::ipc::Channel<PtyMessage>` (`{ kind: "data", data }`, puis `{ kind: "exit", code }`) donné par `pty_resume`, `pty_new_session` et `run_integrated` (`onOutput`). Un rattachement remplace le canal du terminal déjà lancé. Le backend numérote les messages de chaque canal à partir de 0 : `src/pty.ts` crée donc un canal neuf à chaque appel (`outputChannel(key)`), et tous les canaux d'une clé alimentent la même distribution (terminal affiché, `watchPtyOutput`). L'ancien canal, lâché par le backend, se ferme tout seul côté interface.

`pty-exit` n'est plus un évènement : la fin passe par le même canal, ce qui garantit qu'elle arrive après la dernière sortie (les gros messages d'un canal passent par une requête asynchrone et pouvaient être doublés par un évènement).

Vérifié dans l'aperçu avec le faux terminal de `devMock.ts` : affichage, saisie, mode lu après Maj+Tab, `/exit` (bandeau « terminé » après « Au revoir. »), Relancer. `cargo test`, `npm run build`, tests TS passent.

Non fait : `@xterm/addon-webgl` (optionnel). Reste à vérifier à la main dans `npm run tauri dev` : 5 conversations ouvertes, mode et boîte de confirmation de `/model` toujours lus.

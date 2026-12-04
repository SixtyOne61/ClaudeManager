# Instance unique de l'app (clic sur une notification)

Status: resolved

Spec : [../spec.md](../spec.md)

## Constat

Ticket 02 : sous Windows, cliquer sur une notification système d'une app installée peut relancer l'exécutable au lieu de ramener la fenêtre ouverte. L'app n'a pas `tauri-plugin-single-instance` : une seconde instance pourrait s'ouvrir (deux surveillances, deux écritures de `config.json`).

## Ce qu'on veut

- `tauri-plugin-single-instance` : une seconde ouverture ramène la fenêtre existante au premier plan (restaurée si réduite) et se ferme.
- **Ne pas casser les sous-commandes** `claude-manager.exe hook` et `statusline` (`main.rs`) : elles sont traitées avant le démarrage de Tauri et doivent continuer à tourner en parallèle de l'app.
- Si le second lancement porte des arguments exploitables plus tard (ouvrir une conversation), les transmettre à la fenêtre par un évènement (sans usage pour l'instant).

## Vérifications

- `cargo test`, `npm run build`. À la main (app installée) : lancer deux fois l'exe → une seule fenêtre ; les hooks écrivent toujours l'état.

## Comments

- `tauri-plugin-single-instance` (2.x, compatible Tauri 2.12) enregistré **en premier** dans `run()` (`src-tauri/src/lib.rs`). Une seconde ouverture se termine ; `on_second_instance` ramène la fenêtre `main` : `unminimize`, `show`, `set_focus`.
- Sous-commandes `hook` / `statusline` : traitées dans `main.rs` avant `run()`, donc le plugin n'est jamais initialisé pour elles ; elles tournent toujours en parallèle de l'app.
- Arguments : si la seconde ouverture en porte (hors chemin de l'exécutable), évènement `second-instance` vers la fenêtre principale, charge utile `string[]`. Aucun écouteur côté interface pour l'instant. Test unitaire sur l'extraction des arguments.
- Clic sur une notification : la fenêtre reprend le focus, ce qui déclenche l'approximation existante de `src/notify.ts` (affichage de l'onglet signalé) ; rien à changer côté front.
- Reste à vérifier à la main sur l'app installée : lancer deux fois l'exe (une seule fenêtre, restaurée si réduite) ; cliquer sur une notification avec l'app réduite ; les hooks écrivent toujours l'état pendant que l'app est ouverte.
- Attention : le verrou est lié à l'identifiant de l'app (`tauri.conf.json`), un `tauri dev` lancé pendant que l'app installée tourne se termine aussitôt et ramène l'app installée (et inversement).

# Instance unique de l'app (clic sur une notification)

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Constat

Ticket 02 : sous Windows, cliquer sur une notification système d'une app installée peut relancer l'exécutable au lieu de ramener la fenêtre ouverte. L'app n'a pas `tauri-plugin-single-instance` : une seconde instance pourrait s'ouvrir (deux surveillances, deux écritures de `config.json`).

## Ce qu'on veut

- `tauri-plugin-single-instance` : une seconde ouverture ramène la fenêtre existante au premier plan (restaurée si réduite) et se ferme.
- **Ne pas casser les sous-commandes** `claude-manager.exe hook` et `statusline` (`main.rs`) : elles sont traitées avant le démarrage de Tauri et doivent continuer à tourner en parallèle de l'app.
- Si le second lancement porte des arguments exploitables plus tard (ouvrir une conversation), les transmettre à la fenêtre par un évènement (sans usage pour l'instant).

## Vérifications

- `cargo test`, `npm run build`. À la main (app installée) : lancer deux fois l'exe → une seule fenêtre ; les hooks écrivent toujours l'état.

# Notifications système, désactivables

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Quand une conversation dont le terminal intégré est ouvert passe à l'état *à toi* ou *action requise* **et** que l'utilisateur ne la regarde pas (onglet non affiché, ou fenêtre de l'app sans le focus), une notification Windows / macOS : titre de la conversation, « a fini son tour » ou « attend ta permission / ta réponse ».
- Clic sur la notification : l'app passe au premier plan et ouvre l'onglet de la conversation (si la plateforme le permet ; sinon simple mise au premier plan).
- Pas de notification pour les tours tapés par l'app elle-même sans regard de l'utilisateur attendu : analyse de fin de conversation, résumé de passation en cours de rédaction, boucle de review (sauf passage à *action requise*, qui doit toujours être signalé).
- Pas plus d'une notification par conversation et par changement d'état.
- **Réglage** dans l'onglet *Affichage* (ou un nouvel onglet *Notifications* si plus lisible) :
  - case « Notifications système » (activée par défaut) ;
  - deux sous-cases : « Fin de tour » et « Action requise » (activées par défaut).
  - Champs `config.rs` : `notifications_enabled`, `notify_turn_end`, `notify_action_required` (`#[serde(default = …)]` à `true`).
- Plugin `tauri-plugin-notification` (Rust + `@tauri-apps/plugin-notification`), permission ajoutée dans `src-tauri/capabilities/default.json`. Aucun accès réseau.

## Vérifications

- Test Rust : config sans les nouveaux champs → valeurs par défaut `true`.
- `cargo test`, `npm run build`, `npm run i18n:check`.
- Dans `devMock.ts`, l'appel de notification est simulé (log console) pour ne pas casser `npm run dev`.
- Ajouter le terme **Notification système** au GLOSSARY (distinct de *Suggestion*).

# Notifications système, désactivables

Status: resolved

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

## Comments

Fait :

- `config.rs` : `notifications_enabled`, `notify_turn_end`, `notify_action_required`, `true` par défaut (défaut de `Config`, le `#[serde(default)]` de la struct suffit) ; test `notifications_default_when_missing`. `CONFIG_VERSION` inchangé.
- Plugin `tauri-plugin-notification` (Rust, `lib.rs`) + `@tauri-apps/plugin-notification`, permission `notification:default`.
- `src/notifications.ts` : décisions pures (réglages, `notificationFor`, texte) ; tests Vitest dans `src/__tests__/notifications.test.ts`.
- `src/notify.ts` : suit les changements d'état (nouveau `onActivityChange` dans `src/activity.ts`, avec l'état d'avant), le focus de la fenêtre et l'onglet affiché (fourni par `App.tsx`). Notifie seulement à l'entrée dans *à toi* (après un tour, `kind: turn`) ou *action requise* ; rien au lancement, au rechargement de la fenêtre, ni pour la notification d'inactivité qui suit une fin de tour. Tours tapés par l'app : hand off en cours (`isHandoffRunning`) et boucle de review (nouveau `isInReviewLoop`, auteur ou reviewer) → pas de fin de tour, mais *action requise* signalée ; analyse de fin de conversation (`isAnalysing`) → jamais.
- Réglage dans l'onglet *Affichage* : « Notifications système » + sous-cases « Fin de tour » et « Action requise » (grisées si coupé).
- Clic : le plugin ne renvoie pas le clic sous Windows / macOS (`onAction` est réservé au mobile). Approximation : si la fenêtre reprend le focus dans les 20 s après une notification envoyée alors qu'elle ne l'avait pas, et que la conversation est toujours dans l'état signalé, son onglet s'affiche.
- `devMock.ts` : `window.Notification` remplacé par un faux qui écrit dans la console (`[mock] notification système : …`).
- GLOSSARY : terme **Notification système**.

Reste à vérifier à la main (exécutable Tauri) :

- Sous Windows, que le clic sur la notification ramène bien la fenêtre déjà ouverte au premier plan. Avec l'application installée, Windows peut **relancer l'exécutable** (AUMID) au lieu d'activer la fenêtre : l'app n'a pas de `tauri-plugin-single-instance`, une seconde instance pourrait s'ouvrir. En `tauri dev`, la notification porte le nom de PowerShell. Si le clic ne ramène pas l'app, l'onglet ne s'ouvre qu'en revenant soi-même dans la fenêtre dans les 20 s.
- macOS : première notification → demande d'autorisation du système.
- Ressenti : notification de fin de tour quand l'app est en arrière-plan sur l'onglet de la conversation, aucune quand on la regarde.

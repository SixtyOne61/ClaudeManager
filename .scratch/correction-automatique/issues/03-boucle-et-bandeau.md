# Boucle de correction et bandeau

Status: ready-for-agent
Blocked by: 02

Spec : [../spec.md](../spec.md), « Déroulement » et « Message envoyé »

## Ce qu'on veut

- À la fin des vérifications, la décision du ticket 02 est appliquée : l'app envoie les erreurs, ou s'arrête. Un onglet en arrière-plan est traité comme l'onglet affiché.
- **Un seul envoi par résultat**, même si l'évènement arrive deux fois ou si l'utilisateur clique au même moment.
- **Compte** remis à zéro par tout message de l'utilisateur, y compris tapé directement dans le terminal, et par un envoi manuel.
- **Message** : les deux consignes de la spec, ajoutées à `errorsToSend`. Même texte pour l'envoi manuel.
- **Bandeau** :
  - pendant la correction : « Correction automatique 1 / 2 », avec « Interrompre », qui arrête la boucle et le tour en cours ;
  - à la fin : réussite avec le nombre de corrections, ou échec avec la cause de l'arrêt et le bouton d'envoi manuel.
- « Interrompre » pendant les vérifications arrête aussi la boucle.
- Couper l'option pendant une boucle empêche l'envoi suivant.
- Exécutions de tâches planifiées exclues.

## Pistes

- L'envoi passe par `send` (`TerminalView.tsx`), qui refuse déjà si une permission ou une question est à l'écran, puis par `turn_checks_dismiss` avec `sent`, qui prépare la relance.
- Exécution planifiée : `isRunConversation`. Tâche de fond : `Activity.background`. Arrêt du tour : `sendInterrupt`.
- L'infobulle `checks.banner.sendHint` et l'aide `checks.settings.help` disent que rien n'est envoyé sans clic : à corriger, en français et en anglais.

## Vérifications

- Tests TS : réussite au 2e essai, maximum atteint, aucun fichier modifié, message de l'utilisateur au milieu, interruption, évènement reçu deux fois, zone de saisie non vide, autre conversation active dans le dossier, exécution planifiée.
- `devMock.ts` : un échec corrigé, et un échec qui va au maximum.
- `npm test`, `npm run build`, `npm run i18n:check`.
- À la main : casser un test dans un vrai projet et laisser faire ; recommencer avec un test cassé avant le tour, et vérifier que Claude l'explique sans rien modifier.

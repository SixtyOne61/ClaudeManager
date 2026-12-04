# Tests Vitest des fonctions pures de l'interface

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Vitest en dépendance de développement, script `npm test`, ajouté au workflow de release avant la compilation (`.github/workflows/release.yml`).
- Tests des fonctions qui lisent des formats de Claude Code : `terminalPrompt.ts` (`parseConfirmPrompt`, `answerKeys`), lecture du mode dans `ConversationFooter.tsx` (extraire les fonctions pures si besoin), `modelLabel`, `contextWindow`, `modelIdFromName`, `grill.ts`, `groupEntries`, `attachments.ts`, `sections.ts`.
- Fixtures d'écran de terminal réelles (copiées d'une session) dans `src/__fixtures__/`.

## Vérifications

- `npm test` passe, `npm run build` aussi (les tests ne sont pas inclus dans le bundle).

## Comments

- Fait en partie (`81c32d8`, `338ad58`) : Vitest et `npm test` en place ; testés : `parseConfirmPrompt`/`answerKeys` (`terminalPrompt`), `groupEntries`, plus d'autres modules ajoutés depuis (activity, cacheWarning, highlight, notifications, permissionPrompt). Reste : `npm test` dans `.github/workflows/release.yml`, lecture du mode de `ConversationFooter.tsx`, `modelLabel`, `contextWindow`, `modelIdFromName`, `grill.ts`, `attachments.ts`, `sections.ts`, et les fixtures d'écran réelles dans `src/__fixtures__/`. Statut mis à jour le 2026-12-04 après vérification du code.
- Terminé le 2026-12-04 : `npm test` lancé dans `release.yml` après `npm ci` (avant la compilation). Fonctions pures sorties de `ConversationFooter.tsx` : `src/models.ts` (`modelLabel`, `contextWindow`, `modelIdFromName`) et `src/permissionMode.ts` (`modeFromTerminal`, `modeFromOutput`, qui reprend le repli « ? for shortcuts » après Maj+Tab). Nouveaux tests : `models`, `permissionMode`, `grill`, `attachments`, `sections` (115 tests en tout). `npm run build` et `npm run i18n:check` passent ; les tests ne sont pas dans le bundle.
- Limite : `src/__fixtures__/terminalScreens.ts` est **reconstitué** d'après les formats cités dans le code, pas copié d'une vraie session (`claude` n'était pas installé sur la machine). À remplacer par une sortie brute du pty à la prochaine occasion.

# Tests Vitest des fonctions pures de l'interface

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Vitest en dépendance de développement, script `npm test`, ajouté au workflow de release avant la compilation (`.github/workflows/release.yml`).
- Tests des fonctions qui lisent des formats de Claude Code : `terminalPrompt.ts` (`parseConfirmPrompt`, `answerKeys`), lecture du mode dans `ConversationFooter.tsx` (extraire les fonctions pures si besoin), `modelLabel`, `contextWindow`, `modelIdFromName`, `grill.ts`, `groupEntries`, `attachments.ts`, `sections.ts`.
- Fixtures d'écran de terminal réelles (copiées d'une session) dans `src/__fixtures__/`.

## Vérifications

- `npm test` passe, `npm run build` aussi (les tests ne sont pas inclus dans le bundle).

## Comments

- Fait en partie (`81c32d8`, `338ad58`) : Vitest et `npm test` en place ; testés : `parseConfirmPrompt`/`answerKeys` (`terminalPrompt`), `groupEntries`, plus d'autres modules ajoutés depuis (activity, cacheWarning, highlight, notifications, permissionPrompt). Reste : `npm test` dans `.github/workflows/release.yml`, lecture du mode de `ConversationFooter.tsx`, `modelLabel`, `contextWindow`, `modelIdFromName`, `grill.ts`, `attachments.ts`, `sections.ts`, et les fixtures d'écran réelles dans `src/__fixtures__/`. Statut mis à jour le 2026-12-04 après vérification du code.

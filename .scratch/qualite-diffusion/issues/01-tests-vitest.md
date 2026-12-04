# Tests Vitest des fonctions pures de l'interface

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Vitest en dépendance de développement, script `npm test`, ajouté au workflow de release avant la compilation (`.github/workflows/release.yml`).
- Tests des fonctions qui lisent des formats de Claude Code : `terminalPrompt.ts` (`parseConfirmPrompt`, `answerKeys`), lecture du mode dans `ConversationFooter.tsx` (extraire les fonctions pures si besoin), `modelLabel`, `contextWindow`, `modelIdFromName`, `grill.ts`, `groupEntries`, `attachments.ts`, `sections.ts`.
- Fixtures d'écran de terminal réelles (copiées d'une session) dans `src/__fixtures__/`.

## Vérifications

- `npm test` passe, `npm run build` aussi (les tests ne sont pas inclus dans le bundle).

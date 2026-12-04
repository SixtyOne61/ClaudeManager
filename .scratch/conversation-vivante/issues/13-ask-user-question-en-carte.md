# Questions `AskUserQuestion` en carte dans la conversation

Status: ready-for-agent

Blocked by: 11

Spec : [../spec.md](../spec.md) · Décision : [ADR 0008](../../../docs/adr/0008-permissions-en-cartes-dans-la-conversation.md)

## Ce qu'on veut

- Même voie que le ticket 11 pour `AskUserQuestion` (`Kind::Question`) : le hook `PermissionRequest` transmet les questions et leurs options en JSON (`tool_input.questions[]` : `question`, `header`, `options[]` avec `label` / `description`, `multiSelect`).
- Une carte-formulaire dans la conversation (style proche de Grill) : une question par bloc, options cliquables (simple ou multiple), champ « Autre réponse » si Claude Code le propose.
- La réponse est envoyée au terminal **comme au clavier**, en suivant ce que montre l'écran de Claude Code (navigation entre questions, cases, validation). Lire l'écran pour vérifier chaque étape ; au moindre écart, repli sur le terminal.
- Réglage : le même que le ticket 11.

## Vérifications

- Tests Vitest de la lecture de l'écran et de la suite de touches. `cargo test`, `npm test`, `npm run build`, `npm run i18n:check`. Vérification à la main avec un vrai `claude`.

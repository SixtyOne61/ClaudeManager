# Questions `AskUserQuestion` en carte dans la conversation

Status: resolved

Blocked by: 11

Spec : [../spec.md](../spec.md) · Décision : [ADR 0008](../../../docs/adr/0008-permissions-en-cartes-dans-la-conversation.md)

## Ce qu'on veut

- Même voie que le ticket 11 pour `AskUserQuestion` (`Kind::Question`) : le hook `PermissionRequest` transmet les questions et leurs options en JSON (`tool_input.questions[]` : `question`, `header`, `options[]` avec `label` / `description`, `multiSelect`).
- Une carte-formulaire dans la conversation (style proche de Grill) : une question par bloc, options cliquables (simple ou multiple), champ « Autre réponse » si Claude Code le propose.
- La réponse est envoyée au terminal **comme au clavier**, en suivant ce que montre l'écran de Claude Code (navigation entre questions, cases, validation). Lire l'écran pour vérifier chaque étape ; au moindre écart, repli sur le terminal.
- Réglage : le même que le ticket 11.

## Vérifications

- Tests Vitest de la lecture de l'écran et de la suite de touches. `cargo test`, `npm test`, `npm run build`, `npm run i18n:check`. Vérification à la main avec un vrai `claude`.

## Comments

Fait :

- `activity.rs` : la `Notification` permission_prompt qui suivrait un `PermissionRequest` AskUserQuestion reste une question et garde ses questions (`carry_request`, test dans `keeps_permission_request`).
- `src/questionPrompt.ts` (fonctions pures, `src/__tests__/questionPrompt.test.ts`) : `askQuestions` (lecture de `tool_input.questions[]`) ; `parseQuestionScreen` lit l'écran avec la demande pour référence : question affichée (onglets ←/→ sautés, question coupée sur plusieurs lignes), options dans l'ordre avec descriptions, cases `[ ]`/`[✔]`/`[x]`/☐/☒, curseur ❯/›/>, ligne « Autre réponse » (« Type something. »), ligne « Next/Submit », « Chat about this » ignorée, cadre │ toléré, écran final « Review your answers / Submit answers » ; refuse une autre question, d'autres options, une boîte de permission, un écran remonté dans l'historique. `planStep` / `driveQuestionAnswers` : une étape à la fois (flèches jusqu'à la ligne → curseur vérifié ; Entrée → la question doit changer ; case : Espace, puis Entrée si Espace n'a rien fait ; texte libre tapé sur la ligne « Autre réponse » → texte vérifié ; « Next », ou Tab sans ligne Next ; « Submit answers » sur l'écran final). Chaque étape attend l'effet à l'écran (1,5 s) ; sinon échec. Testé contre un faux écran de Claude Code qui réagit aux touches (deux questions + validation, une seule question, texte libre, case par Entrée, pas de ligne Next, écran figé, écran illisible). `stepQuestionWatch` : lecture → carte, repli après 1,5 s, réactivation si les questions sont encore là 3 s après l'envoi.
- `QuestionCard.tsx` : carte-formulaire (blocs de questions du style Grill, pastille `header`, options avec description, choix unique ou cases, « Autre réponse » avec champ si Claude Code la propose, progression n/N), « Envoyer les réponses » (actif quand tout est répondu, Ctrl/⌘+Entrée), « Ouvrir le terminal » toujours présent, Échap = refus (comme au clavier, la zone de saisie revient avec le focus).
- `TerminalView.tsx` : sur *action requise* / question AskUserQuestion lisible et réglage `permissionCards` actif, la carte remplace la zone de saisie au lieu de faire remonter le terminal ; repli sur le terminal si l'écran n'est pas reconnu en 1,5 s ou au premier écart pendant l'envoi (écran lu écrit dans la console). Garde dans `send` : tant que les questions sont à l'écran, la zone de saisie n'envoie rien. Pendant la carte, le terminal caché garde sa taille (sinon la carte, haute, le réduisait à quelques lignes et Claude Code redessinerait ses questions trop petites).
- Réglage : le même que le ticket 11, libellé « Demandes de permission et questions dans la conversation ».
- `devMock.ts` : un message contenant « question » finit sur deux questions (choix unique, choix multiple) + écran de validation ; « question simple » (une question), « question inconnue » (écran illisible → repli). Flèches, Tab, Entrée, Espace, texte, Échap pris en compte. Vérifié dans le navigateur (`npm run dev`) : réponses React + Unitaires + « Tests de charge » bien reçues par le faux terminal ; repli sur le terminal pour « question inconnue ».
- GLOSSARY : **Carte de questions**.

Reste à vérifier avec un vrai `claude` (non fait ici, aucune session réelle avec AskUserQuestion n'était disponible) :

- Le format réel de l'écran (onglets, libellés « Type something. », « Next »/« Submit », écran « Review your answers », cases) : les écrans des tests sont reconstitués. Si l'écran n'est pas lu, le terminal remonte.
- Les touches : Espace ou Entrée pour cocher, texte tapé directement sur la ligne « Autre réponse », Tab pour passer à la question suivante, avance automatique après une réponse en choix unique, écran de validation pour une seule question.
- Qu'aucune `Notification` permission_prompt n'arrive pour AskUserQuestion, ou qu'elle soit bien gardée comme question.
- Le refus par Échap (suite de Claude Code).
- La carte de permission (ticket 11) peut aussi réduire le terminal caché quand elle est haute (différence de code) : non modifié ici.

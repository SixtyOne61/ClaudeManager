# Une permission en attente disparaît, puis un message peut la valider

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : bug. Gravité : haute. Vu dans le code, pas reproduit.

## Constat

- `src-tauri/src/activity.rs:291` : tout `PreToolUse` ou `PostToolUse` met la conversation « en cours », sans regarder s'il vient d'un sous-agent ou d'un outil lancé en parallèle.
- La carte de permission disparaît alors que la boîte est toujours à l'écran du terminal.
- `guardPermission` (`src/components/TerminalView.tsx:448`) s'arrête si l'état n'est pas « permission » : il ne relit pas l'écran. Le message part (collage puis Entrée) et peut valider l'option sélectionnée, en général « Yes ». Contraire à l'ADR 0008.

Le ticket `code-review/02` a corrigé un cas voisin (message de la review), pas celui-ci.

## Ce qu'on veut

- **D'abord reproduire** avec une permission en attente pendant qu'un sous-agent ou un outil parallèle se termine. Noter les hooks reçus, dont un éventuel `agent_id`.
- Avant tout envoi, relire l'écran quel que soit l'état connu. Boîte de permission ou de questions présente : rien n'est envoyé, la carte (ou le terminal) revient, le texte reste dans la zone.
- L'événement d'un autre outil n'efface plus une permission ou une question en attente. L'outil autorisé, un refus, une interruption ou une fin de tour l'effacent toujours.
- Une réponse de Claude qui contient une liste numérotée ne doit pas bloquer l'envoi à tort.
- Vérifier que les envois sans onglet affiché (review, file, correction automatique) sont couverts aussi.

## Vérifications

- Tests Rust : permission de l'outil A, puis `PostToolUse` de l'outil B → toujours en attente ; `PostToolUse` de A → en cours.
- Test TS : état « en cours » avec une boîte à l'écran → envoi refusé.
- Si le cas ne se reproduit pas, le noter dans `## Comments` et garder au moins la relecture de l'écran.

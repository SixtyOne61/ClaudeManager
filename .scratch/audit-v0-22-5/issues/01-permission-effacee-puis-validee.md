# Une permission en attente disparaît, puis un message peut la valider

Status: done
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

## Comments

**Reproduit** le 30 décembre 2026 avec Claude Code 2.1.358 (pseudo-terminal, hooks enregistrés).

Hooks reçus pendant que la boîte est à l'écran :

- `PreToolUse` / `PostToolUse` des autres sous-agents (avec leur `agent_id`), et des lectures parallèles du même agent (sans `agent_id` si c'est l'agent principal).
- `Stop` de l'agent principal, qui finit son tour avant ses sous-agents (`background_tasks` les liste), puis `UserPromptSubmit` (`<task-notification>`) quand un autre sous-agent finit. Ce cas n'était pas dans le constat : la conversation passait « à toi ».
- `PermissionRequest` porte `agent_id`, mais pas de `tool_use_id`. Un refus dans un sous-agent n'envoie aucun hook. Deux demandes : les boîtes passent dans l'ordre d'arrivée.

Corrigé :

- `activity.rs` (`still_pending`) : seuls l'outil autorisé (même agent, même outil, mêmes paramètres), un refus (lu dans le `.jsonl` de l'agent), une interruption ou une fin de tour effacent la demande. Le `Stop` de l'agent principal ne l'efface pas si le sous-agent qui demande tourne encore.
- `src/pendingBox.ts` : `sendMessage` relit l'écran avant chaque envoi, et de nouveau avant l'Entrée. Tous les envois y passent (saisie, hand off, review, file, tâches planifiées, correction automatique, analyse). Une réponse avec une liste numérotée ne bloque pas : la zone de saisie de Claude Code est alors à l'écran.
- L'écran lu est le bas du terminal, même si l'utilisateur a remonté l'historique.

Vérifié : les hooks enregistrés (8 scénarios) rejoués dans `next_activity` ; 480 écrans relevés, dont 101 avec une boîte, sans erreur. L'app elle-même n'a pas été lancée : le retour de la carte n'a pas été vu à l'écran.

Limites :

- Sans terminal monté dans la fenêtre (reviewer sans onglet, fenêtre de diff), l'écran n'est pas lisible : l'envoi est refusé d'après l'état seul.
- Demande sans détail (formulaire MCP) : on ne sait pas quel outil l'a posée, un autre outil l'efface encore. La relecture de l'écran protège l'envoi.

Suite à la review :

- Hooks simultanés : un verrou par conversation (`state/<id>.lock`, attente de 2 s au plus) couvre la lecture et l'écriture de l'état, côté hooks et côté app.
- Un rappel d'inactivité (`idle_prompt`) n'efface plus une demande en attente. Précaution : il n'est pas arrivé en 75 s environ avec une boîte ouverte (2 essais).

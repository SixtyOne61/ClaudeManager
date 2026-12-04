# Permissions et `AskUserQuestion` en cartes cliquables

Status: ready-for-human

Spec : [../spec.md](../spec.md)

## Pourquoi humain

_Rouvre une décision : la spec `chat-integre` met « répondre aux permissions avec des boutons de l'app » hors périmètre, en s'appuyant sur l'ADR 0001._ Il faut trancher dans un nouvel ADR avant de coder.

## Arguments

- `ConfirmCard` (`terminalPrompt.ts`) lit déjà une boîte de Claude Code sur l'écran du terminal et envoie les touches au clic de l'utilisateur (`/model`). Une carte de permission cliquée par l'utilisateur reste **sa** réponse : l'app ne décide rien.
- Le hook `PermissionRequest` reçoit `tool_name` et `tool_input` : pour `AskUserQuestion`, les questions et options sont en JSON, ce qui permet un vrai formulaire (comme Grill) sans lire l'écran.
- Risque : l'écran de permission change selon les versions de Claude Code ; repli obligatoire sur le terminal.

## À décider

- Accepte-t-on des boutons « Autoriser / Autoriser toujours / Refuser » dans la conversation ?
- Le terminal reste-t-il accessible en un clic dans tous les cas ?

# Une demande de permission s'affiche en carte dans la conversation, et c'est le clic de l'utilisateur qui répond

Jusqu'ici, une demande de permission de Claude Code faisait remonter le terminal intégré par-dessus la conversation : l'utilisateur répondait au clavier dans l'interface de Claude Code, puis le terminal redescendait. La spec « chat intégré » mettait les boutons de permission hors périmètre, en s'appuyant sur l'ADR 0001 (« l'app ne répond jamais elle-même à une demande de permission »).

Ce basculement casse la lecture de la conversation à chaque outil sensible. Et la règle de l'ADR 0001 porte sur **qui décide**, pas sur **où l'on clique** : `ConfirmCard` lit déjà la boîte « Switch model? » sur l'écran du terminal et envoie les touches quand l'utilisateur clique sur une option. On applique le même principe aux permissions.

## Décision

- Une demande de permission s'affiche comme une **carte dans la conversation**, à la place de la zone de saisie (comme `ConfirmCard` et le formulaire Grill) :
  - ce qui est demandé, lisible : commande Bash et sa description, fichier et différence de code (Edit, Write, MultiEdit), URL (WebFetch), nom et arguments d'un outil MCP… lus dans le `tool_input` que le hook `PermissionRequest` transmet déjà ;
  - les **options telles que Claude Code les affiche** (« Yes », « Yes, and don't ask again for … », « No, and tell Claude what to do differently »…), lues sur l'écran du terminal, dans leur ordre et avec leur libellé exact.
- **Seul un clic de l'utilisateur répond.** Le clic envoie au terminal les mêmes touches qu'au clavier (flèches jusqu'à l'option, puis Entrée ; Échap pour refuser). Aucune option n'a le focus par défaut, et Entrée tapé dans la zone de saisie ne valide jamais une permission.
- **Le clic ne vaut que pour la demande affichée.** L'écran est relu juste avant d'envoyer les touches, contenu de la boîte compris : si la demande a changé, rien n'est envoyé et la carte montre la nouvelle, boutons inactifs un court instant. Si le hook parle d'une autre demande que la boîte, la carte montre le contenu de la boîte.
- **La boîte de Claude Code reste la référence.** Si ses options ne sont pas reconnues sur l'écran (format changé, boîte inconnue), l'app retombe sur le comportement d'avant : le terminal remonte. Un bouton **Ouvrir le terminal** reste toujours sur la carte.
- Un réglage *Affichage* « Demandes de permission dans la conversation » (activé par défaut) permet de revenir au terminal.
- La boucle de review se met toujours en pause sur une permission (ADR 0004) : la carte s'affiche dans la conversation concernée.

## Options écartées

- **Répondre par le hook `PermissionRequest`** (sortie JSON `allow` / `deny`) : le processus du hook devrait attendre le clic de l'utilisateur, avec le délai maximal des hooks, et l'app deviendrait juge de la permission au lieu de Claude Code. Les options propres à Claude Code (« ne plus demander pour… ») seraient perdues.
- **Garder le terminal** : conforme, mais c'est la principale rupture de l'expérience par rapport à Claude Desktop.

## Conséquences

- Contredit la ligne « Répondre aux demandes de permission avec des boutons de l'app » de `.scratch/chat-integre/spec.md` (hors périmètre), qui renvoie désormais ici. L'ADR 0001 reste vrai : l'app ne décide jamais à la place de l'utilisateur.
- La lecture de l'écran doit être testée sur des captures réelles (tests Vitest) et tolérer un changement de format (repli sur le terminal).
- Les questions `AskUserQuestion` suivent la même voie, dans un ticket séparé.

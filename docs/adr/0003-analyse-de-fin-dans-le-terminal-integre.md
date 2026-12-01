# L'analyse de fin de conversation tourne dans le terminal intégré de la conversation, pas dans un `claude -p` à part

Pour repérer les demandes qui méritent un skill, l'app pose une dernière question à la conversation quand l'utilisateur la **termine** (à l'origine un bouton, aujourd'hui la commande `/kill-and-check-skill` du module Skills). Cette question pourrait partir dans un `claude -p --resume <id> --fork-session` lancé en arrière-plan, sur une copie de la conversation. Ce serait contraire à l'ADR 0001, qui interdit `claude -p` avec l'abonnement.

L'app suit donc le modèle du résumé de passation :

1. L'onglet disparaît, mais le terminal intégré reste vivant sans être affiché.
2. L'app y tape la question comme l'utilisateur l'aurait fait, ce qui reste dans l'esprit de l'ADR 0002 puisque tout part de son geste.
3. Elle attend la fin du tour, lit la réponse dans le `.jsonl`, puis arrête le terminal.

La question utilise le modèle de la conversation. Son contexte vient d'être utilisé, donc il est encore dans le cache de prompt, et aucun `/model` n'est tapé, ce qui pourrait changer le modèle par défaut de l'utilisateur.

## Options écartées

- **`claude -p --resume <id> --fork-session`** : la conversation reste propre, mais c'est interdit par l'ADR 0001, et la copie créée sur le disque devrait être cachée puis supprimée.
- **Changer de modèle pour l'analyse** (Haiku) : le contexte serait relu sans cache, donc pour un coût voisin et un jugement moins sûr. Il faudrait aussi taper `/model`, avec un effet de bord sur la session.

## Conséquences

- La question `[Analyse de fin de conversation]` et sa réponse restent dans la conversation. On les revoit si on la reprend.
- Le processus `claude` survit quelques secondes à quelques dizaines de secondes après la fermeture de l'onglet. Rouvrir la conversation pendant l'analyse l'annule.
- Le cache de prompt a une durée de vie limitée : 5 minutes ou une heure, selon ce que Claude Code écrit (lu dans `usage.cache_creation` du `.jsonl`). Si le dernier tour est plus ancien, toute la conversation est relue sans cache, ce qui peut faire 100 000 jetons ou plus pour une ligne de JSON. L'analyse est donc sautée quand le cache a probablement expiré sur une grosse conversation : dernière réponse plus ancienne que cette durée de vie **et** contexte de plus de 60 000 jetons. Les petites et moyennes conversations sont toujours analysées, car leur relecture coûte peu.
- La question demande de ne lancer aucun outil. Si une permission est quand même demandée, le terminal n'est pas affiché pour y répondre : l'analyse est abandonnée au bout de 3 minutes.

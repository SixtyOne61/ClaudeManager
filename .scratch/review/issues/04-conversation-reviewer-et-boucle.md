# `/review` : conversation reviewer et boucle automatique avec l'auteur

Status: ready-for-agent
Blocked by: 01, 03

## Ce qu'on veut

Taper `/review` lance un reviewer en lecture seule qui discute avec l'auteur jusqu'à l'approbation, au maximum N itérations (spec, « Boucle automatique », et ADR 0004).

## Comportement attendu

- **Interception de `/review`** dans la saisie, quand le module est activé et que la conversation est dans l'état *à toi*.
  - Quand le module est désactivé, la commande passe telle quelle.
  - S'il n'y a rien à relire, on affiche un message.
- **Lancement du reviewer** : diff écrit dans un fichier temporaire, puis `claude --session-id … --model … --disallowedTools …` (outils d'écriture et commandes git ou p4 qui écrivent).
  - Premier message : pitch de base, ajout du projet, chemin du diff, liste des binaires, contrat JSON.
  - Le reviewer est enfant de l'auteur dans la barre latérale (lien stocké comme pour le hand off).
- **Relais**
  - Côté auteur : `sendMessage`, puis `waitForTurnEnd`, puis la dernière réponse lue dans le `.jsonl`.
  - Côté reviewer : les remarques deviennent des fils (`r1`…), envoyées à l'auteur sous la forme `[Review #rN]`, puis le nouveau diff et les réponses repartent au reviewer.
  - La lecture du verdict est en Rust (`review.rs`). Si le JSON est invalide, on demande un reformatage une fois, puis on met en pause.
- **Arrêt** : sur `approved`, après N itérations, sur Interrompre ou sur *action requise* (pause). La fenêtre de diff s'ouvre alors.
- **Pendant la boucle** : la saisie de l'auteur est verrouillée et affiche « Review en cours — Interrompre ».
- **Stockage de l'état** : `%APPDATA%\claude-manager\reviews\<conversation>.json`, écrit de façon atomique.

## Vérifications

- Tests Rust : lecture du verdict (valide, absent, invalide, ids inconnus), construction des messages `[Review]`, machine d'états de la boucle (itérations, pause, interruption).

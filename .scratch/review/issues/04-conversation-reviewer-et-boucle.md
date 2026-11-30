# `/pair-review` : conversation reviewer et boucle automatique avec l'auteur

Status: resolved
Blocked by: 01, 03

## Ce qu'on veut

Taper `/pair-review` lance un reviewer en lecture seule qui discute avec l'auteur jusqu'à l'approbation, au maximum N itérations (spec, « Boucle automatique », et ADR 0004).

## Comportement attendu

- **Interception de `/pair-review`** dans la saisie, quand le module est activé et que la conversation est dans l'état *à toi*.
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

## Comments

Fait :
- **Backend** :
  - `src-tauri/src/review/state.rs` : la review, les fils et les messages, stockés dans `reviews\<auteur>.json` ;
  - `src-tauri/src/review/exchange.rs` : messages au reviewer et à l'auteur, lecture du verdict, découpage de la réponse de l'auteur par `#rN` ;
  - les commandes `review_*` dans `review/mod.rs` ;
  - `pty_new_session` reçoit `review_of`.

  10 tests.
- **Interface** :
  - `src/modules/review/loop.ts` : la boucle et le store des reviews (évènement `review-changed`) ;
  - `ReviewBanner.tsx` : l'état de la boucle, « Interrompre », la pause sur permission, les liens entre l'auteur et le reviewer ;
  - l'interception de `/pair-review` dans `TerminalView`, et la saisie de l'auteur verrouillée pendant la boucle.

Écarts et choix :
- **Reviewer plus strict que prévu.** Il est lancé avec `--disallowedTools Bash,PowerShell,Edit,Write,MultiEdit,NotebookEdit` : sans shell du tout, il ne lit qu'avec Read, Grep et Glob. Il reçoit aussi `--add-dir <dossier des diffs>` (les diffs sont hors du dépôt, pour ne pas apparaître dans `git status`) et `--model` si un modèle est réglé.
- **Lancement en arrière-plan.** Le reviewer tourne sans onglet. Il apparaît dans la barre latérale, rangé juste après l'auteur dans sa section, et l'ouvrir retrouve son terminal.
- **Pause sur permission.** La boucle continue d'attendre la fin du tour. Le bandeau passe en « Review en pause : … attend ta réponse », et l'utilisateur répond dans le terminal.
- **Changements demandés sans rien à transmettre** : la boucle s'arrête, faute de quoi avancer.
- **App fermée en pleine boucle** : au chargement suivant, la review passe à la relecture (raison `failed`).
- **Fenêtre de diff** : le bandeau de fin de boucle prévoit « Ouvrir la review » ; le branchement se fait au ticket 05.
- **Non fait : l'essai de bout en bout** avec deux vraies conversations. Il est prévu après le ticket 05.

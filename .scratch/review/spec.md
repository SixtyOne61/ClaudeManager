# Review du code écrit par l'agent

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Module*, *Review*, *Reviewer*, *Auteur*, *Fil de commentaire*, *Changelist de conversation*, *Approuver*). Décisions : [ADR 0001](../../docs/adr/0001-terminal-integre-plutot-que-agent-sdk.md), [ADR 0002](../../docs/adr/0002-observer-la-messagerie-de-claude-code.md), [ADR 0004](../../docs/adr/0004-boucle-de-review-automatique.md), [ADR 0005](../../docs/adr/0005-gestion-de-versions-dans-le-coeur.md).

## Objectif

Faire relire le code écrit par l'agent avant de le pousser :

1. Un agent **reviewer** lit le travail et en discute avec l'agent **auteur**, qui corrige.
2. L'utilisateur relit ensuite le diff dans une fenêtre dédiée. Chaque commentaire ouvre un échange avec l'auteur, affiché sur place.
3. L'utilisateur **approuve**, et l'app pousse (git) ou soumet (p4).

On mélange l'IA et le script : l'IA juge et corrige, et le logiciel fait tout ce qui n'a pas besoin d'elle (la gestion de versions, le relais, les diffs).

## Principes

- **Le module est intégré mais isolé** (pas d'API de plugins pour l'instant). La Review est le premier **module** : il a son propre code, ses propres réglages et il s'active ou se désactive. On extraira une API de plugins quand il y aura un deuxième cas réel.
- **La gestion de versions est dans le cœur** (ADR 0005). Le module Review l'utilise.
- **Ce qu'on relit, c'est ce qu'on pousse** : la changelist cible (p4) ou tout le travail non poussé de la branche (git).
- **Le reviewer est une vraie conversation `claude`** dans le terminal intégré (ADR 0001), en lecture seule.
- **La boucle automatique est permise par `/pair-review`, bornée, visible, interruptible, et ne touche jamais aux permissions** (ADR 0004).

## Couche gestion de versions (cœur)

- **Détection** par projet (ADR 0005) : git, p4 ou aucune. Le résultat est mis en cache et peut être corrigé dans les réglages du projet.
- **Changelist de conversation (p4)** :
  - Elle est créée à la première modification, avec la description `[Claude] <titre de la conversation>`.
  - Hooks :
    - `PreToolUse` sur Edit, Write et MultiEdit : `p4 edit -c <CL> <fichier>` si le fichier existe dans le dépôt ;
    - `PostToolUse` sur Write : `p4 add -c <CL>` pour un nouveau fichier.
  - Le lien conversation → CL est stocké par l'app.
  - Après un submit, la prochaine modification crée une nouvelle changelist.
- **Changelist cible** :
  - en p4, c'est la changelist de conversation par défaut, avec un sélecteur parmi les changelists en attente. Si la conversation n'en a pas (commencée avant le module, ou changelist faite à la main), c'est la changelist où sont ouverts les fichiers qu'elle a modifiés (outils Edit et Write de son `.jsonl`, puis `p4 opened`), qui devient sa changelist de conversation ;
  - en git, c'est le travail non poussé de la branche (modifications non commitées, fichiers non suivis et non ignorés, commits en avance sur le distant).
- **Opérations** :
  - lister les fichiers (état : modifié, ajouté, supprimé, binaire) ;
  - calculer le diff par fichier ;
  - `p4 reconcile -n` pour repérer les fichiers hors changelist ;
  - ajouter un fichier à la changelist ;
  - commit et push (git), submit (p4).
- **Jamais** de force-push, de rebase ou de merge automatique, ni de saisie de mot de passe. Une erreur affiche la sortie brute.
- **Sans gestion de versions** : `/pair-review` reste possible, mais « Approuver » ne pousse rien. Il clôt simplement la review.

## Module Review : réglages

- Les réglages gagnent un onglet **Modules**, qui contient l'option « Review » (activée ou désactivée).
- Quand le module est activé, un onglet **Review** apparaît. Il contient :
  - le pitch de base du reviewer (modifiable, avec « Rétablir le défaut ») ;
  - le nombre maximum d'itérations (3 par défaut) ;
  - le modèle du reviewer (par défaut l'alias `opus`, que Claude Code résout vers le dernier Opus de l'abonnement) ;
  - un sélecteur de projet, puis pour ce projet l'**ajout de pitch**, la surcharge du modèle et la **commande de vérification** (`cargo test`, `npm run check`…, vide par défaut).
- Tout est stocké dans `config.json`, sous `modules.review` : `{ enabled, basePitch, maxIterations, model, projects: { <clé projet>: { pitchAddition, model, checkCommand } } }`.
- Quand le module est désactivé, l'onglet disparaît mais les données sont conservées, et `/pair-review` passe tel quel à Claude Code.

## Déclenchement : `/pair-review`

- Quand le module est activé, l'app intercepte `/pair-review` tapé dans la saisie d'une conversation. La commande n'est pas envoyée à Claude Code. Son nom évite de masquer une commande de Claude Code (comme `/review`).
- Elle n'est acceptée que dans l'état *à toi*.
- S'il n'y a rien à relire (changelist vide, aucun travail non poussé), on affiche un message et rien n'est lancé.

## Boucle automatique reviewer ↔ auteur

1. L'app calcule le diff de la changelist cible et l'écrit dans un fichier temporaire. Les fichiers binaires ne sont pas inclus, seulement listés.
2. Elle lance une **conversation reviewer**, enfant de celle de l'auteur :
   - commande : `claude --session-id <uuid> --model <modèle> --tools=Read,Grep,Glob --strict-mcp-config` (liste blanche de lecture : ni shell, ni écriture, ni `Agent`, ni web ; aucun serveur MCP) ;
   - le terminal tourne sans affichage : l'app répond elle-même à la question de position du curseur que la console Windows pose au démarrage ;
   - premier message : le pitch de base, l'ajout du projet, ce que l'utilisateur a demandé à l'auteur (voir ci-dessous), le résultat de la vérification (voir ci-dessous), le diff lui-même (coupé au-delà de 60 000 caractères, avec la liste des autres fichiers), la liste des binaires et le contrat de réponse. Il n'y a pas de fichier de diff hors du dépôt : `--add-dir` ferait poser une question de confiance.
   - **demande de l'utilisateur** : l'app extrait de son `.jsonl` les messages que l'utilisateur a tapés chez l'auteur (sans les commandes, ni les messages `[Review…]` et `[Analyse de fin de conversation]` tapés par l'app). Le premier message d'une suite de hand off, reconnu à son texte, donne le résumé de passation, présenté comme tel : c'est lui qui porte la demande d'origine. Chaque message est coupé vers 1 500 caractères (3 000 pour le résumé) ; au-delà de 8 000 en tout, on garde le premier et les plus récents, avec « (N messages omis) ». Pour un gros `.jsonl` dont seule la fin est lue, le début du fichier est relu pour retrouver ce premier message. Les messages sont cités (`> `), avec la consigne de vérifier que le changement répond à la demande, sans plus ni moins. Elle n'est renvoyée qu'à « Repasser par le reviewer » ;
   - **vérification** : si le projet a une commande de vérification, l'app la lance avant chaque message au reviewer (premier passage, suites, « Repasser par le reviewer »), dans le dossier de l'auteur, par le shell (`cmd /C` ou `sh -c`), au plus 10 minutes (au-delà : arrêtée, « délai dépassé »). Le bandeau affiche « vérification… » ; « Interrompre » l'arrête. Succès : une ligne « Vérification `<commande>` : OK ». Échec : le code de sortie et la fin de la sortie (vers 8 000 caractères) dans un bloc de code, avec la consigne qu'un échec lié au changement est `blocking`.
3. Le reviewer peut lire tout le dépôt pour avoir le contexte. Il termine chaque tour par un bloc JSON :

   ```json
   { "verdict": "approved" | "changes_requested",
     "remarks": [{ "file": "…", "lines": [12, 18], "severity": "blocking" | "suggestion" | "nit", "message": "…" }],
     "threads": [{ "id": "r3", "status": "resolved" | "kept", "reply": "…" }] }
   ```

   Le vocabulaire du contrat est en ASCII ; l'app accepte encore l'ancien (`bloquant`, `détail`, `résolu`, `maintenu`), et une valeur inconnue vaut `suggestion` ou `kept`. L'affichage reste traduit (« bloquant », « suggestion », « détail »).

   Si le bloc est absent ou invalide, l'app demande une fois de le reformater. Au deuxième échec, la boucle se met en pause et l'utilisateur prend la main.
4. Chaque remarque devient un **fil de commentaire** (id `r1`, `r2`…). L'app tape chez l'auteur un message `[Review]` qui liste les remarques avec leur id (`[Review #r3] src/foo.rs:12-18 — …`). L'auteur répond point par point en reprenant les id, et corrige ce qu'il juge utile : il peut refuser une remarque fausse ou hors sujet en expliquant pourquoi. L'app garde au plus 10 remarques par passage (les `blocking` d'abord) ; le pitch par défaut demande de vérifier un bug avant de le signaler et réserve `blocking` aux bugs, pertes de données, failles et écarts avec la demande. À la suite, le reviewer ne rouvre pas un point résolu et ne maintient une remarque que si l'argument de l'auteur est faux.
5. À la fin du tour de l'auteur, l'app recalcule le diff (nouvel instantané `diff-<n>.diff`) et renvoie au reviewer les réponses de l'auteur et **seulement ce qui a changé depuis le diff qu'il a relu**, par fichier : le diff complet des fichiers modifiés ou ajoutés depuis, la liste des fichiers sortis du diff et celle des fichiers inchangés. Le diff complet n'est renvoyé que quand le reviewer n'a plus le précédent (« Repasser par le reviewer », instantané introuvable). On revient alors à l'étape 3.
6. La boucle s'arrête :
   - sur `approved` : s'il reste des remarques non bloquantes, l'auteur les reçoit quand même et y répond une fois, sans nouveau passage du reviewer. L'instantané approuvé est gardé (`approvedSnapshot`) : la fenêtre de diff signale les fichiers modifiés depuis ;
   - après N itérations ;
   - sur « Interrompre » : aussitôt, le tour lancé par l'app étant arrêté (Échap) ;
   - si le message tapé ne lance aucun tour en une minute (message non parti) ;
   - si une conversation passe en *action requise* (une permission ou une question) : c'est une pause, et l'utilisateur prend la main.

   Dans tous les cas, **la fenêtre de diff s'ouvre**.
7. Pendant la boucle, la saisie de l'auteur est verrouillée et affiche « Review en cours — Interrompre ».

## Fenêtre de diff

- C'est une **fenêtre Tauri séparée**, qu'on peut placer sur un second écran. Elle est liée à la conversation de l'auteur. Le composant `DiffView` existant peut servir de base.
- Elle contient :
  - à gauche, la liste des fichiers avec leur état ;
  - le diff (côte à côte ou unifié) ;
  - les **fils de commentaire** sur place ;
  - un encart **Hors changelist** (p4), avec le bouton « Ajouter à la changelist » par fichier ou pour tous ;
  - le **message de commit ou la description de la changelist**, proposé par l'auteur et modifiable ;
  - le bouton **Approuver**.
- Les fichiers binaires sont listés (modifié, ajouté ou supprimé) sans diff. On peut les commenter au niveau du fichier.
- Le diff se rafraîchit à chaque fin de tour de l'auteur, sans perdre la position de lecture.
- Les fichiers dont le diff a changé depuis l'approbation du reviewer portent le badge « modifié après la review IA », avec un rappel en haut (« N fichiers modifiés après l'approbation du reviewer »). Le badge disparaît quand le reviewer repasse.

## Fils de commentaire

- **Un modèle unique**, que le fil soit ouvert par le reviewer ou par l'utilisateur : il est ancré sur un fichier et une plage de lignes, ou sur le fichier entier.
- **Chaque message porte la couleur et l'étiquette de son émetteur** : reviewer IA, auteur IA ou humain.
- **Commenter déclenche immédiatement un échange.**
  - Le message de l'utilisateur part chez l'auteur sous la forme `[Review #c12] <fichier>:<lignes> — <texte>`, avec la consigne de répondre puis de corriger s'il le juge utile.
  - La réponse finale de l'auteur, lue dans le `.jsonl`, s'affiche dans le fil.
  - L'utilisateur peut répondre dans le fil.
- **File d'attente** : l'auteur traite un message à la fois. Les messages suivants attendent, et le fil affiche « en attente » ou « l'auteur répond… ». Ce que l'utilisateur tape directement dans la conversation de l'auteur passe aussi par cette file.
- **Ancrage** : le fil suit son contenu quand les lignes bougent. S'il ne retrouve plus son contenu, il est marqué **obsolète** et reste visible, rattaché au fichier.
- **Résolution** :
  - c'est l'utilisateur qui résout un fil ;
  - l'auteur ou le reviewer peuvent seulement *proposer* la résolution ;
  - les fils résolus sont repliés.
- **Pas de nouvelle review IA automatique** après les commentaires de l'utilisateur. Une case « Repasser par le reviewer » relance la boucle.

## Approuver

- Le bouton est **grisé tant que l'auteur travaille**. Il reste actif s'il reste des fils ouverts, avec l'avertissement « N fils non résolus ».
- **git** : `git add -A`, puis `git commit -m <message>`, puis `git push`. S'il n'y a pas de branche distante, `push -u origin <branche>`. En HEAD détachée, on refuse.
- **p4** : `p4 submit -c <CL>`, avec la description modifiée.
- **En cas d'erreur** (session p4 expirée, distant en avance, conflit, trigger qui refuse) : on affiche la sortie brute, la review reste ouverte, et un bouton « Demander à l'auteur » envoie l'erreur à l'auteur.
- **En cas de succès** : la review est clôturée et la conversation du reviewer est archivée.

## Cycle de vie et stockage

- L'état d'une review (fils, messages, statut, itération, changelist cible) est enregistré par conversation dans `%APPDATA%\claude-manager\reviews\<conversation>.json`, écrit de façon atomique.
- Fermer la fenêtre de diff ne perd rien : on peut la rouvrir depuis la conversation.
- La conversation du reviewer reste visible comme enfant jusqu'à l'approbation.
- Un nouveau `/pair-review` après une approbation repart de zéro.

## Hors périmètre (pour l'instant)

- Une API de plugins générique.
- Le pitch de projet versionné dans le dépôt (`.claude/review.md`).
- Une review à plusieurs reviewers.
- Le merge ou le rebase assisté.

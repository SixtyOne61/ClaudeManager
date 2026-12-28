# L'app lance les tests et le build à la fin des tours, sans clic

Claude lance souvent les tests, le build et les contrôles pour confirmer son travail, et leur sortie passe dans son contexte même quand tout réussit. L'app les lance à sa place à la fin d'un tour qui a modifié du code : un succès ne coûte aucun jeton.

L'app exécute donc des commandes à chaque tour sans qu'on le lui demande, alors que jusqu'ici elle n'agissait jamais d'elle-même. C'est accepté à ces conditions :

- **Validation préalable.** Seule une commande que l'utilisateur a validée est lancée. Changer la commande ou son dossier retire la validation. Le texte des scripts npm qu'elle lance est retenu avec elle : s'il change, elle est suspendue jusqu'à une nouvelle validation.
- **Réglage par projet**, coupé par défaut et gardé dans la configuration de l'app : un dépôt cloné n'apporte pas de commande à lancer.
- **Aucun jeton sans clic.** Un échec s'affiche dans la conversation ; il n'est envoyé à Claude que par le bouton prévu. Exception : la correction automatique, si l'utilisateur l'active pour le projet ([ADR 0017](0017-correction-automatique-bornee.md)).

Le déclenchement part des fichiers modifiés pendant le tour : outils d'édition lus dans le `.jsonl`, complétés en git par une photo de l'arbre de travail prise par le hook au début du tour. Claude est prévenu par le contexte du hook `SessionStart`, à la création de la conversation seulement.

La liste est proposée une fois par projet, sans appel à un modèle : commandes que Claude a déjà lancées, puis fichiers du projet. La reconnaissance est une liste fermée : une commande, une option ou un script douteux n'est pas proposé. Tant que l'utilisateur n'a pas répondu, le début de chaque tour est noté sans photo git : seuls les fichiers modifiés par les outils d'édition déclenchent la proposition.

Ensuite, la liste est comparée au projet à chaque fin de tour, avant tout lancement. Une commande nouvelle, changée, disparue ou impossible à lancer est proposée, jamais appliquée seule ; un refus est retenu tant que l'écart ne change pas, et une commande suspendue le reste. Si rien n'est détecté, une conversation peut chercher les commandes, seulement sur un clic et après avoir annoncé qu'elle consomme des jetons ; sa réponse passe par la même validation.

## Options écartées

- **Un hook `Stop` qui lance les tests et renvoie l'erreur à Claude** : la correction part toute seule, et une boucle peut coûter cher sans que l'utilisateur l'ait voulue. L'[ADR 0017](0017-correction-automatique-bornee.md) permet une boucle choisie et bornée, pilotée par l'app et non par un hook.
- **Demander à Claude de ne pas lancer les tests, sans les lancer** : les erreurs seraient découvertes plus tard.
- **Un bouton « Vérifier »** : il serait oublié, et Claude continuerait de vérifier lui-même.
- **Vérifier dans une copie du dossier** : dépendances à réinstaller, et build à refaire en entier.

## Conséquences

- Les conversations de la file du Chantier, les reviewers et les boucles de review n'ont ni vérification ni consigne : elles ont leur propre commande de vérification (ADR 0004 et 0009).
- Un nouveau message arrête les vérifications en cours. Leurs fichiers sont vérifiés à la fin du tour suivant.
- Une vérification dont les erreurs ont été envoyées à Claude est relancée à la fin du prochain tour qui modifie un fichier, même hors de ses motifs.
- Un tour interrompu (Échap) ou arrêté par une erreur d'API n'est pas vérifié.
- En Perforce, sans photo, un fichier modifié par une commande shell est retrouvé par sa date : à la fin du tour, l'app cherche dans le dossier les fichiers qui correspondent à un motif et ont été écrits depuis le début du tour. Les dossiers générés et le `Content` d'Unreal ne sont pas parcourus, et la recherche s'arrête après 10 secondes. Une suppression par le shell n'est pas vue ; un fichier récupéré par `p4 sync` pendant le tour compte comme modifié.
- Dans un même dossier, les modifications d'une autre conversation ou de l'utilisateur pendant le tour comptent aussi : au pire, une vérification de trop.
- L'état d'une commande est jugé dans le dossier de la conversation. Un script modifié dans un worktree, puis validé, suspend donc la commande dans le dossier principal jusqu'à la fusion, et inversement.
- Les fichiers modifiés pendant qu'une commande est suspendue ne sont pas vérifiés après coup : elle reprend à la prochaine modification qui la concerne.
- Seuls les scripts de `package.json` sont retenus : une recette de `Makefile` ou un fichier de script peut changer sans nouvelle validation.
- Activé en cours de conversation, le réglage lance les vérifications, mais Claude n'est pas prévenu et peut les lancer aussi.

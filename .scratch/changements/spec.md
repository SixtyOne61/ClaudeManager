# Changements et relecture guidée

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Changements*, *Photo de tour*, *Review*, *Fil de commentaire*). Décisions : [ADR 0015](../../docs/adr/0015-photo-du-contenu-a-chaque-tour.md), [ADR 0005](../../docs/adr/0005-gestion-de-versions-dans-le-coeur.md), [ADR 0013](../../docs/adr/0013-verifications-de-fin-de-tour-lancees-par-l-app.md). Origine : [feuille de route](../../docs/roadmap.md).

## Objectif

Relire le travail des agents est ce qui coûte le plus de temps, à cause du volume et des choix difficiles à comprendre. Aujourd'hui, l'app ne montre un diff que pendant une review. On veut :

1. voir à tout moment ce qu'une conversation a modifié ;
2. ne lire que ce qui est nouveau et utile ;
3. savoir pourquoi chaque changement a été fait.

## Principes

- **Dans le cœur**, disponible même quand le module Review est désactivé.
- **Aucun jeton sans clic.** Tri, repli et explications affichées d'office suivent des règles fixes, sans modèle.
- **Rien de caché.** Ce qui est replié ou d'origine incertaine reste listé et compté.
- **On ne pousse pas d'ici.** Approuver envoie tout le travail non poussé, pas seulement ce qui est affiché : cela reste à `/pair-review`.

## Accès

- Ligne sous la réponse, en fin de tour : « 5 fichiers modifiés · +120 −30 · **Voir** ». **Voir** ouvre les Changements limités à ce tour.
- Action **Changements** sur la conversation et dans la palette : ouvre toute la conversation.
- Pas de ligne si rien n'a changé, ni sans git ni Perforce.

## Fenêtre

- Une fenêtre par conversation, comme celle de la review, dont elle reprend l'affichage : unifié ou côte à côte, blancs ignorés, fichier entier, outil de diff externe.
- **Étendue** : toute la conversation par défaut, ou un tour choisi dans une liste (heure et début de la demande).
  - Toute la conversation : de la première photo de tour à l'état actuel des fichiers.
  - Un tour : de sa photo de début à sa photo de fin. Pour le tour en cours, jusqu'à l'état actuel.
- **Origine incertaine** : groupe des fichiers que les outils d'édition de la conversation, sous-agents compris, n'ont pas touchés. Il est déplié par défaut : quand l'agent travaille par le shell, son propre travail s'y trouve.
- Le diff se rafraîchit à la fin de chaque tour.

## Perforce

- Fichiers modifiés par les outils d'édition, et fichiers de la changelist de la conversation (celle du lot pour un ticket, réduite au travail du ticket).
- Toute la conversation seulement, sans choix du tour.
- La fenêtre affiche : « Les fichiers modifiés par une commande shell n'apparaissent que s'ils sont dans la changelist. » L'encart « Hors changelist » est repris.

## Commentaires

- Commenter une ligne, une plage ou un fichier ouvre un fil de commentaire, envoyé à la conversation comme dans une review, et sa réponse s'affiche sur place.
- Les fils des Changements et ceux d'une review sont séparés. Pendant la boucle automatique d'une review, on ne peut pas commenter ici.

## Relecture guidée

- **Lu** : case par fichier, retenue après fermeture. Un fichier lu est replié. S'il change ensuite, il se décoche et porte « Modifié depuis ta lecture ». La case vaut pour l'étendue « toute la conversation ». L'en-tête affiche « 3 lus sur 8 ».
- **Repli d'office** : fichiers de lock, code généré, changements de blancs seuls. La raison est affichée, un clic déplie.
- **Ordre** : code, tests, puis documentation et configuration. Alphabétique à l'intérieur de chaque groupe.
- **Pourquoi, d'office** : à côté d'un changement, la demande de l'utilisateur et le dernier texte écrit par l'agent avant la modification, avec un lien vers ce passage. Pour un changement fait par le shell, seule la demande du tour est affichée.
- **Pourquoi ?** : bouton qui pose la question à la conversation dans un fil, au clic. L'agent est prié d'expliquer sans rien modifier.

## Hand off

La suite d'une conversation a ses propres Changements, à partir de son premier tour. Ceux de la parente restent consultables tant qu'elle n'est pas archivée.

## Hors périmètre

- Commiter, pousser, soumettre ou annuler un changement depuis cette fenêtre.
- Résumé rédigé par un modèle, classement par risque.
- Liste commune de ce qui reste à relire dans tous les projets.
- Projets sans git ni Perforce.

## Étapes

Tickets 01 à 06 : Changements. Tickets 07 à 10 : relecture guidée. Chaque partie peut faire l'objet d'une version.

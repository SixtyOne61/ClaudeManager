# En Perforce, les tickets d'un lot partagent une changelist, et leur review part d'une photo

Un fichier ouvert n'est que dans une seule changelist par workspace, et rien n'est soumis entre deux tickets. Avec une changelist par conversation (ADR 0005), un ticket qui modifiait un fichier déjà ouvert par le ticket précédent ne l'avait pas dans sa changelist, et sa review ne le montrait pas.

- **Une changelist par lot.** Les conversations lancées pour les tickets d'un lot (par la file ou par « Lancer ») partagent une changelist `[Claude] <lot>`, jusqu'à sa soumission. La modification suivante en crée alors une nouvelle.
- **Une photo de départ par ticket.** Avant le premier message, l'app note les fichiers déjà ouverts dans le workspace et copie ceux qui sont du texte. La review d'un ticket compare à cette photo : elle ne montre que son travail, même dans un fichier partagé. Un fichier resté dans la changelist d'un autre lot y figure aussi, si la conversation l'a modifié.
- **Un ticket relancé** reprend la photo de son lancement précédent tant que la changelist du lot n'est pas soumise : le premier essai reste relu.
- **On n'approuve pas un ticket seul.** Soumettre pousse toute la changelist. Avec `/pair-review`, la fenêtre de diff s'ouvre sur « Ce ticket seulement » si la changelist contenait déjà du travail ; il faut choisir toute la changelist pour approuver. Ce qui est relu reste ce qui est poussé (ADR 0005).
- **Hand off.** La suite continue dans la changelist de sa parente, ticket ou non.

## Options écartées

- **Une changelist par ticket, le fichier partagé étant déplacé vers la dernière** (`p4 reopen -c`) : la première devient incomplète, et la review du second montre le travail des deux.
- **Mettre chaque ticket de côté avec `p4 shelve`** : l'étagère d'un fichier partagé contient aussi le travail des tickets précédents.
- **Une changelist pour tout le Chantier** : des features sans rapport seraient soumises ensemble.

## Conséquences

- Un fichier modifié par deux lots reste dans la changelist du premier : les deux sont à soumettre dans cet ordre.
- Un binaire déjà ouvert et modifié par le ticket apparaît dans sa review, mais son diff externe part de la version du dépôt : il n'est pas copié, vu sa taille possible.
- Deux conversations qui travaillent en même temps dans le même workspace peuvent se voir dans la review l'une de l'autre.

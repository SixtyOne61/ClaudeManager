# Pourquoi : retrouver la raison dans la conversation

Status: done
Blocked by: 04

Spec : [../spec.md](../spec.md), « Relecture guidée »

## Ce qu'on veut

- Pour chaque bloc de changements, retrouver l'appel d'outil d'édition qui l'a produit, puis la demande de l'utilisateur et le dernier texte de l'agent écrit avant cet appel.
- Plusieurs appels pour un même bloc : montrer le plus récent, les autres au clic.
- Aucun appel correspondant (shell, code repris ensuite) : montrer la demande du tour seulement, sans deviner. Si le tour est lui-même inconnu, ne rien montrer.
- Affichage discret, déplié au clic, avec un lien qui ramène à ce passage dans la conversation.
- Les textes tapés par l'app (review, analyse de fin) ne sont pas présentés comme une demande de l'utilisateur, comme dans `review/request.rs`.

## Vérifications

- Tests Rust : un appel, plusieurs appels, sous-agent, shell, bloc modifié deux fois.
- À la main sur trois vraies conversations : noter en commentaire la part des blocs qui ont une raison utile.

## Comments

- Cœur : `src-tauri/src/changes_why.rs`, commande `changes_reasons`, appelée après l'affichage du diff. Interface : `src/components/ChangesWhy.tsx`, « Raison » dans l'en-tête `@@` du bloc, ou au-dessus du changement dans un fichier entier.
- Un appel est rattaché à un bloc si son texte (ses lignes entières, quand Claude Code a noté le fichier d'avant) est à un seul endroit du fichier, sans couper un mot, sinon par celles de ses lignes qui y sont uniques. Dans le doute, il ne l'est pas. Les appels refusés ou en échec sont ignorés.
- Sans appel, en git : demande du dernier tour qui a modifié le bloc, d'après les photos. En Perforce, sans photos, le tour est inconnu : rien n'est affiché.
- Le texte de l'agent est cherché depuis la demande seulement : la réponse du tour d'avant n'est pas une raison. Dans un tour ouvert par l'app (`[Review…]`, analyse de fin) ou par une autre conversation, seul ce texte est affiché. Le résumé de passation d'une suite est présenté comme tel.
- Sous-agent : son dernier texte, avec la demande qui l'a lancé ; le lien mène au lancement.
- Le lien ouvre l'onglet de la conversation au besoin. Pour une conversation archivée, il mène à sa place dans les archives. Le début d'une conversation de plus de 4 Mo n'est pas affiché : le lien n'y défile pas.

Mesure sur trois vraies conversations. Elles datent d'avant les photos de tour : l'avant et l'après viennent des commits git, et les blocs sans appel comprennent tout ce qui a été commité par ailleurs.

| Conversation | Blocs | Demande et texte de l'agent | Demande seule | Sans appel |
| --- | --- | --- | --- | --- |
| MyAlbum, 14 décembre | 61 | 18 (30 %) | 1 | 42 |
| MyAlbum, 15 novembre | 54 | 30 (56 %) | 10 | 14 |
| FeatureDBTool, 15 novembre | 50 | 18 (36 %) | 3 | 29 |

- Dans les fichiers touchés par les outils d'édition, 80 blocs sur 94 ont un appel. Dans la conversation du 15 novembre (MyAlbum), les blocs sans appel vérifiés viennent d'un script lancé par le shell.
- Les raisons relues (un échantillon) sont justes, mais un même texte sert souvent à plusieurs fichiers.
- Quand l'agent n'édite que par le shell (tickets récents de ce projet), il ne reste que la demande du tour : le bouton « Pourquoi ? » (ticket 10) y sera plus utile.
- Pas vérifié : la demande du tour sur une vraie conversation avec photos (tests seulement), et la fenêtre dans l'app installée (interface vérifiée avec les données fictives).

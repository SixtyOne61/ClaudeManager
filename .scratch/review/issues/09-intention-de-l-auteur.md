# Reviewer : donner la demande de l'utilisateur (extraite par script)

Status: resolved

## Pourquoi

Le reviewer reçoit le pitch, le diff et le contrat (`exchange::reviewer_first`), mais ne sait pas ce que l'utilisateur a demandé à l'auteur. Il ne peut donc pas repérer le défaut le plus courant du code écrit par un agent : **il fait autre chose que ce qui était demandé** (périmètre dépassé, oubli, mauvaise interprétation).

Décision : l'app extrait par script les messages de l'utilisateur dans le `.jsonl` de l'auteur. Ça ne coûte aucun tour, et c'est fidèle.

## Ce qu'on veut

- **Extraction (`src-tauri/src/review/`) :** une fonction pure qui prend les entrées du `.jsonl` de l'auteur (`conversation::read_chunk`) et renvoie ses messages :
  - garder les `Entry::User { command: false }`, dans l'ordre ;
  - exclure les messages tapés par l'app : ceux qui commencent par `[Review` ou par `[Analyse de fin de conversation]` (`skills::MARKER`), et le premier message d'une suite de hand-off ;
  - couper chaque message à **1 500 caractères** environ (avec « … ») ;
  - plafonner l'ensemble à **8 000 caractères** environ. Si on dépasse, on garde **le premier message** (la demande initiale) et **les plus récents** qui tiennent, avec une ligne « (N messages omis) » entre les deux.
- **Message au reviewer :** `reviewer_first` ajoute, avant le diff, une section « Ce que l'utilisateur a demandé à l'auteur ». La consigne indique de vérifier que le changement répond à cette demande, sans plus ni moins. Les messages sont cités (`> `), pour ne pas être pris pour des consignes adressées au reviewer.
- **`reviewer_followup` et `review_resume_loop` :** pas de nouvel envoi, la demande est déjà dans le contexte du reviewer. Exception : la reprise (« Repasser par le reviewer ») après un redémarrage du terminal, où elle est renvoyée.
- **Pitch :** ajouter au pitch par défaut un point « conformité à la demande ».

## Vérifications

- Tests Rust de l'extraction :
  - commandes et messages `[Review…]` exclus ;
  - coupe par message ;
  - plafond qui garde le premier et les derniers ;
  - conversation sans message → section absente.
- Test de `reviewer_first` : la section apparaît avant le diff.
- `cargo test`.

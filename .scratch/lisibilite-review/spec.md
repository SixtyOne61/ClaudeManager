# Lisibilité de la fenêtre de review

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Review*, *Reviewer*, *Fil de commentaire*, *Changelist cible*, *Changements*). Suite de [review](../review/spec.md) et de [changements](../changements/spec.md), dont la fenêtre partage l'affichage du diff.

## Objectif

Dans la fenêtre de diff d'une review, les fils de commentaire coupent le code : ils s'affichent en pleine largeur, dépliés, avec une zone de réponse chacun. Le code n'est pas coloré, et rien ne dit par quoi commencer. On veut :

1. lire le code sans perdre les remarques de vue ;
2. aller droit aux remarques importantes ;
3. ne pas relire ce qui l'a déjà été, ni ce qui n'a pas d'intérêt.

## Principes

- **Rien de caché.** Un fil ou un fichier replié reste visible sur une ligne, listé et compté.
- **Un seul affichage.** Le diff et les fils sont communs à la review et aux Changements (`DiffView.tsx`, `CommentedFile.tsx`, `ThreadView.tsx`) : les points 1, 3 et 4 valent pour les deux fenêtres.
- **Aucun jeton de plus**, et rien ne change dans la boucle automatique ni dans le diff envoyé au reviewer.

## 1. Fils compacts

- **Fil replié** : une seule ligne sous le code, avec la gravité (ou l'émetteur, pour un fil de l'utilisateur), le début du premier message, le nombre de réponses et l'état (« répond… », en attente, sans réponse, résolution proposée, résolu, obsolète). Un clic n'importe où sur la ligne, hors boutons, le déplie.
- **Dépliés d'office** : les fils ouverts de gravité bloquante. Tous les autres sont repliés.
- **Reste déplié** le fil que l'utilisateur vient d'ouvrir ou auquel il vient de répondre, pour voir arriver la réponse.
- **Résoudre** replie le fil ; **Rouvrir** le déplie.
- **Répondre** : un bouton ouvre la zone de réponse. Elle est déjà ouverte si une réponse est en cours de rédaction.
- Le choix de l'utilisateur est gardé tant que la fenêtre est ouverte, même si le fil change de place dans le diff.

## 2. Liste des remarques

- Dans la colonne de gauche de la fenêtre de review, au-dessus des fichiers : les fils ouverts, avec gravité, fichier et ligne, et début du message.
- Ordre : bloquants, suggestions, fils de l'utilisateur, détails ; puis l'ordre des fichiers et des lignes.
- Les fils résolus et obsolètes sont comptés dans une ligne repliée, sous la liste.
- Un clic amène au fil et le déplie, après avoir déplié son fichier s'il le faut.
- **N** et **P** : fil ouvert suivant et précédent, dans l'ordre de la liste. Sans effet pendant la frappe, comme **L** dans les Changements.

## 3. Lignes visées

- Un trait dans la marge couvre toutes les lignes d'un fil ouvert, de la couleur de sa gravité, ou de celle de l'utilisateur.
- Si plusieurs fils se recouvrent, la gravité la plus haute l'emporte, dans l'ordre de la liste.
- Côte à côte : du côté du nouveau fichier, le seul que désignent les fils.
- Ni trait pour un fil résolu ou obsolète, ni pour un fil sur le fichier entier.

## 4. Code plus lisible

- Coloration syntaxique du diff, avec le moteur et les couleurs des différences de code de la conversation (`highlight.ts`).
- Le surlignage des mots modifiés reste visible par-dessus.
- Les lignes longues sont coupées entre les mots, et dans un mot seulement s'il ne tient pas sur une ligne.
- Langage inconnu, moteur pas encore chargé ou fichier très gros : texte brut, comme aujourd'hui.

## 5. Ordre, repli et « Lu »

Repris des Changements, avec les mêmes règles et les mêmes textes :

- **Ordre** : code, tests, documentation et configuration, puis alphabétique.
- **Repli d'office**, avec la raison : fichiers de lock, code généré, blancs seuls. Un fichier qui porte un fil ouvert n'est pas replié d'office.
- **Lu** : une case par fichier, qui le replie. Si son diff change ensuite, elle se décoche et le fichier porte « Modifié depuis ta lecture ». Touche **L** pour marquer et passer au suivant, « 3 lus sur 8 » dans l'en-tête.
- Les marques d'une review sont **séparées de celles des Changements** : les deux fenêtres ne comparent pas au même point de départ. Elles disparaissent avec la review.
- « Lu » ne bloque pas **Approuver** : c'est un repère pour l'utilisateur.

## Tickets

| Ticket | Sujet |
|---|---|
| 01 | Fils compacts |
| 02 | Liste des remarques et navigation |
| 03 | Lignes visées marquées |
| 04 | Coloration et coupure des lignes |
| 05 | Ordre et repli d'office |
| 06 | Case « Lu » |

## Hors périmètre

- Colonne de commentaires à droite du code : elle prendrait trop de largeur, surtout côte à côte.
- Liste des remarques dans la fenêtre Changements.
- Raisons et « Pourquoi ? » dans la review.
- Détection des blocs déplacés, résumé du diff par un modèle.

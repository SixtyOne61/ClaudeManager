# Ordre et repli d'office dans la review

Status: ready-for-agent
Blocked by: 02

Spec : [../spec.md](../spec.md), « Ordre, repli et "Lu" »

## Ce qu'on veut

- Fichiers de la review dans l'ordre de lecture des Changements : code, tests, documentation et configuration, puis alphabétique.
- Lock, code généré et blancs seuls repliés d'office, avec la raison. Un clic les déplie.
- Un fichier qui porte un fil ouvert n'est pas replié d'office.
- Aller à un fil (liste, **N**, **P**) déplie son fichier, même replié à la main.
- L'ordre et le repli ne changent que l'affichage : le diff envoyé au reviewer, l'interdiff et ce qui est approuvé restent les mêmes.

## Pistes

- Règles : `changes_triage.rs` (`triage`), déjà pures. Ce qui les alimente est dans `changes.rs` : `p4_files` et `p4_head` partent d'un `FileDiff`, comme la review, et peuvent servir de base commune.
- En git, `linguist-generated` se lit avec `git::flags`. En Perforce, il n'y a pas de `.gitattributes`.
- Hors UTF-8, un diff décodé peut cacher un changement : garder la règle des Changements, qui ne replie pas dans ce cas.
- `vcs_files` ne sert aujourd'hui qu'à la fenêtre de review : c'est là que l'ordre et `folded` s'ajoutent, pas dans `files_view`, dont dépend le reste.
- Côté interface : `Folding` de `DiffView.tsx`, que seule la fenêtre Changements utilise.

## Vérifications

- Tests Rust : ordre et raisons en git et en Perforce, `-linguist-generated`, fichier supprimé, diff envoyé au reviewer inchangé.
- Tests des Changements toujours verts, sans règle recopiée.
- Tests TS : fil ouvert dans un fichier de lock, puis fil résolu.

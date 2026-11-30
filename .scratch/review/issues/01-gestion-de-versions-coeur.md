# Gestion de versions dans le cœur : détection, état, diff, push et submit

Status: resolved

## Ce qu'on veut

Une couche Rust `src-tauri/src/vcs/`, testée, que le module Review utilise. Voir la spec (« Couche gestion de versions ») et l'ADR 0005.

## Comportement attendu

- **Détection par projet**
  - git si un `.git` existe dans un dossier parent, sinon p4 si `p4 where <dossier>` réussit, sinon aucune.
  - Le résultat est mis en cache dans `ProjectPrefs` (`vcs: auto | git | p4 | none`) et peut être corrigé.
- **Lister les fichiers de la cible** (modifié, ajouté, supprimé, binaire) :
  - git : travail non commité, fichiers non suivis et non ignorés, commits en avance sur le distant ;
  - p4 : une changelist en attente.
- **Diff par fichier** (texte unifié) et diff complet écrit dans un fichier.
- **p4** :
  - lister les changelists en attente ;
  - `reconcile -n` pour les fichiers hors changelist ;
  - ajouter un fichier à une changelist (`edit`, `add` ou `delete -c`).
- **Approbation**
  - git : `add -A`, `commit`, puis `push` (ou `push -u origin <branche>`). En HEAD détachée, on refuse.
  - p4 : `submit -c` avec la description.
  - Erreur : la sortie brute est renvoyée. Jamais de force, de rebase, de merge ni de mot de passe.
- **Commandes Tauri** : `vcs_detect`, `vcs_files`, `vcs_diff`, `vcs_pending_changelists`, `vcs_out_of_changelist`, `vcs_add_to_changelist`, `vcs_approve`.

## Vérifications

- Tests sur des dépôts git temporaires : détection, fichiers non suivis, commits en avance, HEAD détachée.
- Tests de l'analyse des sorties p4, sur des sorties enregistrées.

## Comments

Fait : `src-tauri/src/vcs/` (`mod.rs`, `git.rs`, `p4.rs`, `diff.rs`), 17 tests, plus un test p4 en lecture seule sur un vrai workspace (`CM_P4_TEST_DIR=… cargo test -- --ignored p4_live`).

- **Diff renvoyé avec la liste des fichiers.** `vcs_files` renvoie chaque fichier avec son diff unifié (`--- a/` et `+++ b/`). Il n'y a donc pas de commande `vcs_diff` séparée. `full_diff` assemble le texte destiné au reviewer.
- **`PWD` forcé pour chaque commande.** Sous Windows, `p4` cherche son `P4CONFIG` à partir de `PWD` quand cette variable existe, et non du vrai dossier courant.
- **Format de `p4 diff -du` en 2025.1** : `--- //depot…` puis `+++ C:\…`. L'ancien format `==== … ====` reste accepté.
- **Choix forcé du gestionnaire de versions** : `ProjectPrefs.vcs`. La détection est gardée en mémoire par dossier et par choix (`VcsCache`). Il n'y a pas encore d'écran pour la corriger : à ajouter dans les réglages du module (ticket 03).
- **À surveiller** : `p4 reconcile -n` sur la racine d'un gros projet Unreal peut être lent. Le ticket 05 devra l'appeler sans bloquer l'affichage.

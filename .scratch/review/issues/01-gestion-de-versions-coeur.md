# Gestion de versions dans le cœur : détection, état, diff, push et submit

Status: ready-for-agent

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

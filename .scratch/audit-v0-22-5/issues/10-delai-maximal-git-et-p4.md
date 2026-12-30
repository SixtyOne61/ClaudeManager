# Délai maximal pour les commandes git et p4

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : fiabilité.

## Constat

`process::output` (`src-tauri/src/process.rs:46`) attend sans limite. Un serveur Perforce bloqué laisse l'action en attente indéfiniment, sans erreur.

## Ce qu'on veut

- Un délai maximal, choisi selon la commande : court pour une lecture (`p4 info`, `git status`), long pour ce qui dure normalement (gros diff, `reconcile`).
- Au-delà, le processus et ses enfants sont arrêtés (`kill_tree`) et l'erreur nomme la commande et le délai.
- **Commit, push et submit ne sont pas coupés automatiquement** : ils peuvent durer (hooks, gros envoi) et leur résultat serait inconnu.
- Pas de blocage sur un tuyau plein ni sur un processus resté en arrière-plan.
- Un délai dépassé sur `p4 info` ne doit pas être retenu comme « pas de Perforce ».

## Vérifications

- Tests Rust : commande trop lente arrêtée avec ses enfants ; grosse sortie lue en entier ; commande normale inchangée.

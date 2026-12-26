# Changements en Perforce

Status: ready-for-agent
Blocked by: 02, 04

Spec : [../spec.md](../spec.md), « Perforce »

## Ce qu'on veut

- Même commande que le ticket 02, qui réunit les fichiers des outils d'édition et ceux de la changelist de la conversation. Pour un ticket du Chantier, `p4::ticket_files` réduit la changelist de lot à son travail.
- Contenu d'avant : la version du dépôt, ou la photo de départ du ticket.
- Fenêtre : pas de choix du tour, phrase sur la limite du shell, encart « Hors changelist ».
- Les diffs Unreal s'ouvrent comme dans la review (ADR 0007).

## Vérifications

- Tests Rust avec les sorties p4 simulées déjà utilisées par `p4.rs`.
- À la main sur un vrai workspace : fichier édité, fichier ajouté, binaire Unreal.

# Changements en Perforce

Status: done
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

## Comments

- Même commande `changes_files`, branche Perforce dans `p4_files` (`src-tauri/src/changes.rs`) et `p4::conversation_files`. Un fichier modifié par un outil mais ouvert nulle part est listé aussi. Un fichier ouvert mais identique au dépôt ne l'est pas.
- Conversation d'un ticket : comparée à la photo de départ, comme sa review, y compris dans l'outil de diff externe.
- Encart « Hors changelist » partagé avec la review (`src/components/LooseFiles.tsx`). « Ajouter » crée la changelist de la conversation si elle n'en a pas. La recherche n'est refaite qu'à l'ouverture, après un ajout et avec « Rafraîchir » : elle peut être lente.
- Une fois soumis, un travail n'apparaît plus.
- Corrigé au passage dans `diff::with_header` : tout diff p4 de plusieurs blocs perdait le premier, dans la review aussi.
- 05 : `useVcsKind` (`src/changes.ts`) dit si le dossier est en Perforce.

Vérifié en lecture seule sur un vrai workspace : fichier édité, fichier ajouté, fichier modifié sans être ouvert, fichier hors du workspace. Fenêtre vue sur le faux backend. Reste à essayer à la main dans l'app : le diff d'un binaire Unreal dans l'éditeur, et « Ajouter » depuis l'encart, qui écrit dans le workspace (testé avec un serveur simulé seulement).

# Garder les brouillons

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : UX.

## Constat

Le texte de la zone de saisie ne vit que dans le composant (`src/components/ConversationView.tsx:617`). Fermer l'onglet ou quitter l'app le perd sans avertissement.

## Ce qu'on veut

- Un brouillon par conversation, avec ses pièces jointes, retrouvé à la réouverture de l'onglet et au redémarrage.
- Enregistré en local peu après la frappe, sans ralentir la saisie, et à la fermeture.
- Effacé après un envoi réussi ou quand on vide la zone ; gardé si l'envoi échoue.
- Modification d'un message : c'est le brouillon d'avant qui est gardé.
- Une image collée est un fichier temporaire, vidé au démarrage : la garder avec le brouillon, ou retirer la pièce jointe disparue en le signalant.
- Supprimé avec la conversation. Une conversation archivée le garde.

## Vérifications

- Tests TS : écriture, relecture, effacement après envoi, échec d'envoi, modification annulée.
- Essai réel : fermer l'onglet, puis l'app, et retrouver le texte.

# Lire les comptes rendus et en discuter

Status: ready-for-agent
Blocked by: 04

Spec : [../spec.md](../spec.md), « Le compte rendu »

## Ce qu'on veut

- Partie **Comptes rendus** de la vue : du plus récent au plus ancien, filtres par tâche et par projet, lignes pour les exécutions en cours, échouées et sautées.
- Non lus signalés, avec leur nombre dans la barre latérale. Ouvrir un CR le marque lu.
- CR affiché en Markdown, avec tâche, projet, heure prévue, durée et avertissements.
- **Discuter** reprend la conversation qui a fait le travail. Désactivé si elle n'existe plus ; le CR reste lisible.
- **Supprimer** retire le CR, pas la conversation.
- Notification système pour un CR prêt, un échec ou une attente, selon le réglage existant. Pas de seconde notification de fin de tour pour la même conversation.
- Les 200 derniers CR sont conservés.

## Vérifications

- Tests : non lus, filtres, limite de 200, conversation supprimée.
- À la main : lire un CR, puis poser une question par « Discuter ».

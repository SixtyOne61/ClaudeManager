# Lire les comptes rendus et en discuter

Status: done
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

## Comments

- Fait. Liste et lecture : `src/modules/scheduledTasks/ReportsList.tsx` ; non lus : `UnreadReports.tsx` ; règles (non lus, filtres, limite) : `runs.ts` ; notifications : `runner.ts` et `src/notify.ts`.
- **« Discuter »** rouvre la conversation avec les droits habituels, pas ceux de la tâche (question laissée par le ticket 04) : l'utilisateur est alors devant l'écran. Conversation archivée : sa place dans les archives s'affiche.
- **Limite de 200** : les 200 derniers comptes rendus et, à part, les 200 dernières exécutions échouées ou sautées, pour qu'une série d'échecs n'efface aucun compte rendu. L'exception pour une branche non traitée reste à faire au ticket 08 (`pruneRuns`, `removeRun`).
- Seul un compte rendu compte comme non lu, pas un échec.
- Notifications : compte rendu prêt et échec par le suivi des exécutions, sauf « Arrêter » et « app fermée » ; ils suivent le réglage général, comme la file du Chantier. L'attente passe par la notification *action requise* existante.
- « Jamais lancée » devient « Aucun résultat » : les exécutions peuvent maintenant être supprimées.
- Vérifié sur la maquette (`npm run dev`) : lecture, filtre, suppression sans compte rendu, conversation disparue, exécution puis « Discuter ». Reste à faire dans l'app avec le vrai Claude Code : lire un compte rendu, poser une question par « Discuter », voir les notifications système.

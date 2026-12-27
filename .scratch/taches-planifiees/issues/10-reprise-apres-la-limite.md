# Reprise après la limite d'utilisation

Status: done
Blocked by: 06

Spec : [../spec.md](../spec.md), « Déroulement d'une exécution »

## Ce qu'on veut

- Limite atteinte pendant une exécution : *Attente de la limite*, avec l'heure de reprise. Les suivantes attendent.
- À l'heure dite, même reprise que la file du Chantier : menu reconnu à l'écran et fermé, puis message fixe adapté à une tâche. Limite encore atteinte : nouvelle attente. Menu non reconnu : rien n'est tapé, l'exécution passe *Attend ta réponse*, avec notification.
- Code partagé avec la file, sans copie. Une file et une tâche arrêtées par la même limite ne relancent chacune que leur propre conversation.
- PC gardé éveillé pendant l'attente, comme pour la file.

## Vérifications

- Tests : heure connue et inconnue, limite encore atteinte, menu non reconnu, file et tâche en même temps. Les tests de la file passent toujours.

## Comments

- Fait. Reprise commune avec la file : `src/limitResume.ts` (menu reconnu et fermé, message, minuteries), `src/usageLimit.ts` (calcul de l'heure). La file (`queueRunner.ts`) n'a plus sa propre version. Exécution : `runner.ts` (`rateLimited`, `resumeRun`) ; message fixe : `RESUME_RUN_MESSAGE` dans `prompt.ts`.
- Heure inconnue : nouvel essai toutes les 15 min, comme la file.
- **Notification** : le suivi des exécutions annonce la limite avec l'heure de reprise. Celle de l'état de la conversation (« relance ton message ») n'est plus envoyée pour une exécution, puisque l'app relance elle-même.
- Une exécution déjà démarrée est relancée même si sa tâche ou le module a été désactivé entre-temps : elle va à son terme, comme avant ce ticket. « Arrêter » l'interrompt.
- App fermée pendant l'attente : *Échouée* (« app fermée »), pas de reprise au lancement suivant (spec).
- Tests : `scheduledTasksRunner.test.ts` (« limite d'utilisation »), `limitResume.test.ts` (file et tâche arrêtées ensemble).
- Reste à faire : essai dans l'app avec une vraie limite atteinte.

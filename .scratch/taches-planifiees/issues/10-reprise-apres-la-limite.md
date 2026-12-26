# Reprise après la limite d'utilisation

Status: ready-for-agent
Blocked by: 06

Spec : [../spec.md](../spec.md), « Déroulement d'une exécution »

## Ce qu'on veut

- Limite atteinte pendant une exécution : *Attente de la limite*, avec l'heure de reprise. Les suivantes attendent.
- À l'heure dite, même reprise que la file du Chantier : menu reconnu à l'écran et fermé, puis message fixe adapté à une tâche. Limite encore atteinte : nouvelle attente. Menu non reconnu : rien n'est tapé, l'exécution passe *Attend ta réponse*, avec notification.
- Code partagé avec la file, sans copie. Une file et une tâche arrêtées par la même limite ne relancent chacune que leur propre conversation.
- PC gardé éveillé pendant l'attente, comme pour la file.

## Vérifications

- Tests : heure connue et inconnue, limite encore atteinte, menu non reconnu, file et tâche en même temps. Les tests de la file passent toujours.

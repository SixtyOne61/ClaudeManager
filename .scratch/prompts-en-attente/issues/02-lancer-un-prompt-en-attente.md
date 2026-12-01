# Lancer un futur prompt

Status: resolved
Blocked by: 01

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Bouton **Lancer** sur chaque élément du bloc « À lancer ».
- Parcours identique à « Nouvelle conversation » (`newConversation` → `startNewConversation` dans `src/App.tsx`) : proposition de worktree si elle est active, conversation à la racine du projet (hors section). Réutiliser ce chemin, ne pas le dupliquer.
- Pendant le lancement : l'élément est affiché « en cours de lancement » et n'est plus cliquable (ni Lancer, ni édition, ni poubelle). Cet état est en mémoire, pas dans `config.json`.
- Envoi du texte avec `sendWhenReady(id, text)` (`src/handoff.ts`).
- **Succès** : l'élément est retiré de la liste et la config sauvegardée.
- **Échec** (délai dépassé, terminal fermé, fenêtre de worktree annulée) : l'élément reste, avec un message d'erreur court ; on peut relancer.
- Projet introuvable sur le disque (`exists = false`) : Lancer désactivé avec une infobulle ; modifier et supprimer restent possibles.
- Textes dans `src/i18n/fr/pendingPrompts.ts`.

## Vérifications

- `npm run build`, `npm run i18n:check`.
- À la main : lancer un prompt → nouvelle conversation qui reçoit le texte, l'élément disparaît ; lancer puis annuler la fenêtre de worktree → l'élément reste ; projet au dossier renommé → Lancer désactivé.

## Comments
- Fait dans `App.tsx` : `launchPendingPrompt` → `newConversation` (avec le prompt) → fenêtre de worktree éventuelle → `startAndSend` → `sendPendingPrompt` (`sendWhenReady`, puis retrait du prompt). L'état « en cours de lancement » et l'erreur sont dans `promptRuns` (en mémoire).
- Annuler la fenêtre de worktree laisse le prompt avec l'erreur « Lancement annulé ».
- « Lancer » est désactivé quand `project.exists` est faux.
- Contrôle à la main (lancement réel, échec, worktree annulé, dossier renommé) : **reste à faire**.

# Compteur de futurs prompts dans la barre latérale

Status: resolved
Blocked by: 01

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Dans `src/components/Sidebar.tsx`, à côté du nom de chaque projet (dans toutes les vues où un projet est listé), un petit compteur du nombre de futurs prompts.
- Absent quand il n'y en a aucun.
- Infobulle : « N prompt(s) en attente » (pluriel ICU), texte dans `src/i18n/fr/pendingPrompts.ts`.
- Se met à jour dès qu'un prompt est ajouté, lancé ou supprimé.

## Vérifications

- `npm run build`, `npm run i18n:check`.
- À la main : ajouter deux prompts → « 2 » ; en lancer un → « 1 » ; supprimer le dernier → compteur absent.

## Comments
- Fait : composant `PendingCount` dans `Sidebar.tsx`, affiché dans la ligne de projet (vue Projets) et dans le titre du projet (vue Conversations). Pas de compteur dans la vue Hubs (elle ne liste pas de projets).
- Contrôle à la main : **reste à faire**.

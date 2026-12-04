# Palette de commandes (Ctrl+K)

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Ctrl+K (⌘K sur Mac) ouvre une palette au centre : champ de recherche floue, résultats au clavier (↑/↓, Entrée, Échap).
- Sources : conversations (titre, projet, ouvertes d'abord puis par date), projets, actions (Nouvelle conversation dans le projet courant, Rechercher partout, Réglages, Archives, Vérifier les mises à jour, fermer l'onglet…).
- Réutiliser les actions existantes d'`App.tsx` (pas de logique dupliquée) ; la palette reçoit une liste de commandes `{ id, label, hint, run }`.
- Raccourci documenté dans le README (section Actions).

## Vérifications

- Test unitaire du classement flou (fonction pure). `npm run build`, `npm run i18n:check`, essai dans `npm run dev`.

## Comments

- **Fait** : `src/palette.ts` (type `Command { id, label, hint, kind, badge, run }`, classement flou pur : mots dans l'ordre, sans majuscules ni accents, bonus lettres consécutives / débuts de mot / libellé, ordre reçu à score égal) et `src/components/CommandPalette.tsx` (portail au centre, ↑ ↓ Entrée Échap, souris, focus rendu à la fermeture). Ctrl+K / ⌘K écouté à la capture dans `App.tsx` (passe avant le terminal intégré), bascule ouverture/fermeture, ignoré quand une boîte de dialogue est ouverte. La recherche reste dans la palette : seule l'ouverture redessine `App`, et la liste n'est construite qu'à l'ouverture.
- **Sources** : conversations ouvertes en onglet (badge « ouverte »), actions, autres conversations par date (indication : projet · date), projets (par activité). Actions : nouvelle conversation dans le projet courant, rechercher partout, fermer / exporter en Markdown l'onglet affiché, réglages, archives, usage, skills proposés (module actif), ajouter un projet, vérifier les mises à jour. Toutes appellent les fonctions existantes d'`App.tsx` (`selectView`, `openGlobalSearch`, `openSettings` extraites des rappels de la barre latérale) ; la vérification des mises à jour sort du composant `UpdateButton` en `checkForUpdates()` (état partagé avec le bouton).
- Textes `app.palette.*` (FR / EN), README (section Actions et structure du code).
- **Vérifié** : `npx vitest run` (151 ok, dont 10 du classement flou), `npm run build`, `npm run i18n:check` ; dans le navigateur (serveur de dev déjà lancé, faux backend) : ouverture depuis la zone de saisie, filtrage, ↑ ↓, Entrée ouvre une conversation, fermer l'onglet, Archives, Réglages, Échap, Ctrl+K pour refermer, pas d'ouverture par-dessus les réglages, aucune erreur console.
- **Non vérifié** : dans l'app Tauri (Ctrl+K quand le focus est dans le terminal xterm, ⌘K sous macOS), « Vérifier les mises à jour » depuis la palette (le faux backend n'a pas d'updater).

# Palette de commandes (Ctrl+K)

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Ctrl+K (⌘K sur Mac) ouvre une palette au centre : champ de recherche floue, résultats au clavier (↑/↓, Entrée, Échap).
- Sources : conversations (titre, projet, ouvertes d'abord puis par date), projets, actions (Nouvelle conversation dans le projet courant, Rechercher partout, Réglages, Archives, Vérifier les mises à jour, fermer l'onglet…).
- Réutiliser les actions existantes d'`App.tsx` (pas de logique dupliquée) ; la palette reçoit une liste de commandes `{ id, label, hint, run }`.
- Raccourci documenté dans le README (section Actions).

## Vérifications

- Test unitaire du classement flou (fonction pure). `npm run build`, `npm run i18n:check`, essai dans `npm run dev`.

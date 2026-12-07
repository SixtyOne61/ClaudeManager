# Vue Chantier et points d'entrée

Status: done
Blocked by: 01

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Vue Chantier dans un onglet, une par projet (même mécanique d'onglet que la vue Hub).
- Liste des lots avec barre de progression (« 14/15 faits », `wontfix` hors total), ordre de la spec, lots terminés repliés en bas.
- Lot déplié : « Ouvrir la spec », tickets en trois groupes À faire / En cours / Fait triés par numéro ; statut brut en petit s'il est inconnu ; `wontfix` barré ; badge « Bloqué par 02, 03 ».
- Clic sur le titre d'un ticket : ouvre le fichier.
- Bouton « Lancer ▾ » présent mais branché au ticket 04 (désactivé ou absent d'ici là).
- Points d'entrée, seulement si le module est actif et le projet a un chantier : icône sur le projet dans la barre latérale (sans compteur), entrée dans le menu du projet, commande de palette « Chantier : <projet> ».
- Textes FR et EN dans `src/i18n/*/chantier.ts`.

## Vérifications

- Test Vitest du tri des lots et du calcul de progression.
- `npm run build`, `npm run i18n:check`.
- À la main : ouvrir la vue sur ClaudeManager et sur Omninode ; module désactivé → plus d'icône ni d'entrée.

## Comments

- Fait. Vue `src/modules/chantier/ChantierView.tsx` affichée dans la zone principale comme la vue Hub (sélection `{ kind: "chantier", key }`, l'onglet d'accueil devient « Chantier » et y ramène). Calculs purs dans `src/modules/chantier/board.ts` (progression, état et ordre des lots, groupes), testés dans `src/__tests__/chantier.test.ts`. Lots non terminés dépliés, terminés repliés ; badge « Bloqué par » masqué sur les tickets faits. Backend : `chantier_projects(projects)` (projets qui ont un chantier, sans lire les tickets ; vide si module désactivé), relu à chaque scan, et `chantier_open(project, path)` qui n'ouvre qu'un fichier sous `.scratch/` (tests Rust). Points d'entrée : icône sur la ligne du projet, entrée « Chantier » du menu ⋯ du projet, commande de palette « Chantier : <projet> ». Bouton « Lancer » absent (ticket 04). Pas de rafraîchissement automatique (ticket 03).

# Vue Chantier et points d'entrée

Status: ready-for-agent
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

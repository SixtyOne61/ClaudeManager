# Menu des reviewers après `/pair-review `

Status: ready-for-agent
Blocked by: 01

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- L'entrée `/pair-review` du menu `/` (`TerminalView`, liste des commandes de l'app) porte l'indication d'argument `[reviewer]`.
- Quand ce qui précède le curseur est `/pair-review ` suivi d'un nom en cours de frappe (sans autre espace), un second menu s'ouvre, de la même forme que `SlashMenu` / `FileMenu` (mêmes touches, même aide en bas) :
  - « Par défaut » en tête (pitch de base du module) : le choisir laisse `/pair-review` seul ;
  - les reviewers de `list_reviewer_agents(cwd)` non masqués et sans erreur : nom, description, badge *projet* / *personnel*, modèle s'il y en a un ;
  - filtrés avec `filterSlashCommands` (ou la même logique) ;
  - dernière ligne « Gérer les reviewers… » (ouvre l'onglet Review des réglages) ; sans reviewer spécialisé, « Créer un reviewer… » au même endroit.
- Choisir un reviewer complète `/pair-review <nom>` (curseur à la fin) sans envoyer.
- La liste est relue à chaque ouverture du menu, avec un cache par dossier pour un affichage immédiat (comme `loadSlashCommands`).
- Seulement quand le module Review est activé.
- Textes dans `src/i18n/fr/review.ts` et `src/i18n/en/review.ts`.

## Vérifications

- Tests Vitest : détection de la saisie (`/pair-review ` → menu, `/pair-review se` → filtre `se`, `/pair-review securite ` → pas de menu, `/pair-reviewx` → menu `/` normal), complétion, « Par défaut ».
- À la main : menu ouvert, filtré, complété au clavier et à la souris.

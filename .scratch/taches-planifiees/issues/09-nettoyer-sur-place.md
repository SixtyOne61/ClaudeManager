# Nettoyer sur place

Status: ready-for-agent
Blocked by: 05

Spec : [../spec.md](../spec.md), « Nettoyer sur place »

## Ce qu'on veut

- Exécution dans le dossier du projet, git seulement. Elle attend qu'aucune conversation du projet ne soit *en cours*.
- Consigne ajoutée par l'app : Corbeille obligatoire, aucun fichier suivi par git, conversations ouvertes et worktrees non commités ou non fusionnés exclus, liste des éléments supprimés avec leur taille.
- L'app fournit la commande de mise à la Corbeille pour Windows et macOS. Elle doit échouer plutôt que supprimer définitivement, par exemple pour un dossier trop gros pour la Corbeille.
- État git comparé avant et après : tout fichier suivi qui a changé devient un avertissement en tête du CR.
- Le formulaire explique que la Corbeille est une consigne et non un verrou, et que l'espace n'est libéré qu'une fois la Corbeille vidée.

## Vérifications

- Tests : contenu de la consigne, identifiants des conversations ouvertes, attente d'une conversation *en cours*, avertissement.
- À la main, **sur un projet factice seulement** : `node_modules` et `target` se retrouvent dans la Corbeille et se restaurent ; un dossier trop gros échoue sans être supprimé.

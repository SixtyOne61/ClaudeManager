# Une erreur d'affichage vide toute la fenêtre

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : fiabilité.

## Constat

Aucun `ErrorBoundary` dans `src` : une erreur pendant le rendu démonte toute l'interface.

## Ce qu'on veut

- Un `ErrorBoundary` général avec le message, « Copier les détails » et « Recharger ». Recharger ne ferme pas les terminaux : `syncTerminals` les retrouve.
- Un autre autour de chaque onglet et de la vue principale : une conversation qui échoue laisse les autres utilisables.
- L'écran d'erreur fonctionne même si les traductions sont en cause.
- Couvrir aussi les autres fenêtres de l'app, si elles ont leur propre racine React.

## Vérifications

- Erreur provoquée dans un onglet : les autres onglets et la barre latérale restent utilisables.
- Textes en français et en anglais.

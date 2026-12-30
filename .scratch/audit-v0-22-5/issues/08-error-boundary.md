# Une erreur d'affichage vide toute la fenêtre

Status: done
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

## Comments

- Onglet et vue principale : « Réessayer » au lieu de « Recharger », pour ne pas perdre les autres onglets. La fenêtre entière garde « Recharger ». Changer de vue oublie l'erreur de la précédente.
- Textes de l'écran d'erreur dans `src/errorReport.ts`, hors catalogue, en français et en anglais : une langue traduite par Claude voit le français.
- La confirmation de fermeture de l'app est sortie de `App` (`src/closeGuard.ts`) : sinon, après une erreur générale avec un terminal ouvert, la fenêtre ne pouvait plus se fermer.
- Une erreur dans la barre latérale, la barre d'onglets ou une boîte de dialogue affiche l'écran général. « Recharger » ferme alors les onglets sans arrêter les terminaux (leur réouverture : ticket 14).
- Vérifié dans un navigateur avec le backend fictif, erreurs provoquées dans un onglet, la vue principale, la fenêtre entière, Changements et Review. Pas vérifié dans l'app Tauri : le rattachement à un vrai terminal et la fermeture après une erreur.

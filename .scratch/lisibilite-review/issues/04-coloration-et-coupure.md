# Coloration et coupure des lignes

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md), « Code plus lisible »

## Ce qu'on veut

- Coloration syntaxique du diff d'après l'extension du fichier, en unifié et côte à côte, dans la review et les Changements.
- Mots modifiés toujours surlignés par-dessus la coloration.
- Lignes longues coupées entre les mots, et dans un mot seulement s'il est plus long que la ligne.
- Texte brut si le langage est inconnu, si le moteur n'est pas chargé, ou au-delà d'une taille à fixer après mesure.

## Pistes

- `highlightDiff` (`highlight.ts`) colore chaque côté d'un seul tenant, pour garder le contexte des commentaires et des chaînes sur plusieurs lignes. Il prend des `DiffLine` : l'adapter aux `DiffRow` de `diff.ts`, un bloc `@@` à la fois, plutôt que d'en écrire un second.
- Difficulté du ticket : les mots modifiés sont des morceaux de texte (`segs`), la coloration est du HTML. Il faut poser les `<mark>` dans le HTML coloré, sans couper une balise ni une entité (`&lt;`), et sans changer le texte copié.
- Le HTML inséré ne doit venir que de highlight.js, qui échappe le texte, et de nos `<mark>`.
- Coupure : `.review-code` est en `word-break: break-all` ; `.diff-line` utilise déjà `overflow-wrap: anywhere`.
- Ne colorer que les fichiers dépliés. « Fichier entier » peut afficher des milliers de lignes.

## Vérifications

- Tests : mot modifié à cheval sur deux couleurs, entités HTML, commentaire sur plusieurs lignes, ligne sans vis-à-vis, texte identique au brut une fois les balises retirées.
- Mesurer l'affichage d'un gros diff avant et après, et noter la limite choisie dans « Comments ».
- À l'œil : le code reste lisible sur les fonds vert et rouge, en thèmes clair et sombre.

# Coloration et coupure des lignes

Status: done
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

## Comments

- Limites (`highlight.ts`) : au-delà de 300 000 caractères affichés, ou si une ligne dépasse 2 000 caractères, le diff du fichier reste en texte brut.
- Affichage mesuré sous Chromium (TypeScript, une ligne sur dix modifiée), brut puis coloré : 1 000 lignes, 46 Ko : 50 → 100 ms ; 2 500 lignes, 112 Ko : 120 → 200 ms ; 5 000 lignes, 223 Ko : 230 → 410 ms. Au-delà de la limite (10 000 lignes, 446 Ko) : 460 ms, comme en brut.
- La limite par ligne vient d'un blocage constaté : highlight.js met un temps quadratique sur un mot très long (2 000 lettres : 11 ms au pire selon le langage ; 5 000 : 73 ms ; 300 000 : plus de deux minutes).
- Un bloc `@@` qui commence au milieu d'un commentaire ou d'une chaîne est mal coloré : le début n'est pas dans le diff. « Fichier entier » le corrige.
- L'app n'a qu'un thème sombre : il n'y a pas de thème clair à vérifier. Dans le diff, commentaires, mots-clés et ponctuation sont éclaircis, et le fond des mots modifiés un peu allégé, pour rester lisibles sur le vert et le rouge.

# Taille du texte du terminal réglable

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : UX.

## Constat

La taille est fixée à 13 dans `src/components/TerminalView.tsx`.

## Ce qu'on veut

- Un réglage de taille, 13 par défaut, avec des bornes raisonnables.
- Appliqué tout de suite aux terminaux ouverts, avec réajustement des lignes et colonnes.
- Pas de réajustement pendant qu'une carte de permission ou de questions est affichée (`freezeFitRef`) : il attend sa fermeture, sinon l'écran n'est plus lisible par l'app.
- Hors sujet : police, thème clair, petits terminaux des blocs exécutés et de la connexion.

## Vérifications

- Essai réel aux deux bornes : la carte de permission est toujours reconnue.
- Textes en français et en anglais.

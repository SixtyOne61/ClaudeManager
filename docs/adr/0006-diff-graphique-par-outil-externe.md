# Le diff graphique des binaires passe par un outil externe configuré par projet, pas par un rendu intégré

Les assets Unreal (Blueprints, widgets…) sont des binaires : la review les liste sans diff. Les relire demande une vue graphique, comme le « Diff against Depot » de l'éditeur. L'éditeur sait déjà la produire à partir de deux fichiers quelconques (`UnrealEditor.exe <projet> -diff <ancien> <nouveau>`, le mode utilisé par P4V), y compris hors du dossier `Content`.

L'app ne dessine donc rien : un réglage du projet associe un motif de fichier à une commande avec `{old}` et `{new}`. La couche gestion de versions du cœur fournit la version de base (`p4 print #have`, `git show <base>:`), écrite dans un dossier temporaire, et la fenêtre de review lance la commande, détachée.

## Options écartées

- **Redessiner les graphes dans l'app** à partir d'un export (positions des nœuds, liens) : des semaines de travail, un résultat moins bon que l'original, à refaire pour chaque type d'asset.
- **Faire produire le diff par le reviewer via le MCP Monolith** : il faut l'éditeur ouvert, Monolith ne charge que des assets sous `/Game/…` (pas une révision ancienne), et le reviewer devrait sortir de sa liste blanche sans MCP (ADR 0004). Et une vue graphique n'a pas besoin de l'IA.
- **Un réglage propre à Unreal** : l'app resterait liée à un moteur ; le couple motif → commande sert aussi à d'autres formats (images, Office…).

## Conséquences

- Ouvrir un diff Unreal démarre un éditeur complet (environ une minute). Réutiliser un éditeur déjà ouvert : voir l'ADR 0007, qui ajoute une méthode explicite gérée par l'app.
- Le reviewer IA ne voit toujours pas le contenu des binaires ; le lui donner en texte est une étape séparée.

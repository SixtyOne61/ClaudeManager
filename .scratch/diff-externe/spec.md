# Diff graphique par outil externe (Blueprints Unreal…)

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Review*, *Reviewer*, *Changelist de conversation*). Décisions : [ADR 0005](../../docs/adr/0005-gestion-de-versions-dans-le-coeur.md), [ADR 0006](../../docs/adr/0006-diff-graphique-par-outil-externe.md), [ADR 0007](../../docs/adr/0007-diff-unreal-dans-l-editeur-ouvert.md). Spec liée : [review](../review/spec.md).

## Objectif

Dans une review, un `.uasset` (Blueprint, Widget, Data Asset…) est un binaire : aujourd'hui il est seulement listé, sans diff. On veut pouvoir **voir son diff graphique**, celui de l'éditeur Unreal (« Diff against Depot »), depuis la fenêtre de review.

L'app reste **générique** : elle ne connaît pas Unreal. Un réglage de projet associe un motif de fichier à une commande d'outil de diff externe ; pour Powerz, c'est `UnrealEditor.exe … -diff`.

## Principes

- **Aucun token** : c'est de l'affichage, ni le reviewer ni l'auteur n'interviennent.
- **On réutilise l'outil natif** plutôt que de redessiner les graphes (ADR 0006).
- **Le réglage est dans le cœur** (préférences du projet), à côté du gestionnaire de versions forcé ; seule la fenêtre de review l'utilise pour l'instant, car c'est le seul écran qui liste les fichiers d'une changelist.

## Réglage : outils de diff externes

- Dans les préférences du projet (`ProjectPrefs`), une liste ordonnée `externalDiffTools: [{ pattern, command }]`, vide par défaut.
  - `pattern` : un glob sur le chemin relatif (`*.uasset`, `Content/**/*.uasset`). Le premier motif qui correspond l'emporte.
  - `command` : une ligne de commande avec `{old}` et `{new}`, remplacés par des chemins absolus **mis entre guillemets par l'app**. Exemple Powerz :
    `"C:\…\Engine\Binaries\Win64\UnrealEditor.exe" "C:\…\Powerz\Powerz.uproject" -diff {old} {new}`
  - Les chemins de l'éditeur et du `.uproject` sont écrits en dur : pas de détection du moteur.
- Interface : dans les réglages du projet (là où l'on force git/p4), une petite liste éditable motif → commande.

## Fichier « avant »

- La couche gestion de versions fournit la version de base d'un fichier **modifié** :
  - **p4** : `p4 print -o <temp> <fichier>#have` (la révision dont on est parti) ;
  - **git** : `git show <base>:<chemin>`, avec la **même base que le diff de la review** (`git::base` : distant suivi, sinon `HEAD`), pour que la vue graphique montre le même changement que le reste.
- Écrit dans `%TEMP%\claude-manager\diff\<conversation>\<nom>#<rev>.<ext>` (git : `<nom>#<court-sha>.<ext>`). Le `#rev` sert d'étiquette de révision dans la fenêtre de diff d'Unreal.
- Fichier « après » : le fichier **tel qu'il est sur le disque** dans le workspace (les modifications non sauvegardées d'un éditeur ouvert n'y sont pas, comme pour ce qui sera soumis).
- Fichiers **ajoutés ou supprimés** : pas de bouton (rien à comparer).

## Bouton et lancement

- Dans la fenêtre de review, sur chaque fichier **modifié** dont le chemin correspond à un motif :
  - un bouton « Ouvrir le diff » dans la liste des fichiers ;
  - le même bouton dans l'en-tête de la zone de diff quand le fichier est sélectionné. Pour un binaire, il remplace « non comparable ».
- Lancement :
  - par le shell, comme la commande de vérification (`cmd /C` sans fenêtre, ou `sh -c`), dans le dossier racine du projet ;
  - processus **détaché**, sortie ignorée ; l'app n'attend pas sa fin ;
  - pendant ~5 s, le bouton affiche « Ouverture… » ; si le processus se termine en erreur dans ce délai (exécutable introuvable, code non nul), on affiche le code et la sortie brute ;
  - au-delà, on considère que l'outil a démarré (UnrealEditor met environ une minute à afficher le diff).
- `-diff` lance une **nouvelle instance** de l'éditeur, qui se ferme avec la fenêtre de diff. Pour réutiliser l'éditeur déjà ouvert, voir la méthode « Éditeur Unreal ouvert » ci-dessous.

## Méthode « Éditeur Unreal ouvert » (ADR 0007)

- Chaque outil a une `method` : `command` (par défaut, omise dans la config) ou `unrealEditor`, choisie dans une liste à côté du motif.
- `unrealEditor` : l'app cherche (au plus 2 s) un éditeur Unreal dont le dossier de projet contient le fichier, par le Python Remote Execution (`vcs/unreal.rs`), et y exécute `vcs/unreal_diff.py` : copie de la version de base sous `Saved/Diff/`, chargement, `AssetTools.diff_assets`. Environ une seconde.
- Aucun éditeur ne répond : la commande de l'outil sert de repli (typiquement `UnrealEditor.exe … -diff {old} {new}`). Commande vide : erreur qui explique comment activer Remote Execution.
- L'éditeur répond mais le script échoue : erreur avec la sortie de l'éditeur, sans repli.
- Prérequis : Remote Execution activé (Project Settings > Plugins > Python > Enable Remote Execution, ou `bRemoteExecution=True` dans `Config/UserEngine.ini`).
- La version « après » est celle de l'éditeur, modifications non sauvegardées comprises.

## Fichiers temporaires

- Supprimés à la clôture de la review (Approuver) et au démarrage de l'app (tout `%TEMP%\claude-manager\diff\`).
- Un même fichier « avant » est réécrit à chaque clic (la révision `#have` peut avoir changé).

## Faits vérifiés (UE 5.7 de Powerz)

- `UnrealEditor.exe [Projet.uproject] -diff <gauche> <droite>` : `Engine/Source/Editor/UnrealEd/Private/EditorCommandLineUtils.cpp:43-51`, appelé depuis `EditorEngine.cpp:1365`.
- Les fichiers peuvent être **hors de `Content`** : l'éditeur les copie dans `<Projet>/Saved/Diff/` avant `LoadPackage` (`FMergeAsset::Load`, :281-312), précisément pour les fichiers temporaires de Perforce ; `nom#rev` devient l'étiquette de révision (:327-341). Il faut passer le `.uproject` explicitement.
- C'est un éditeur complet (fenêtre principale cachée, `FFauxStandaloneToolManager`), qui quitte quand la dernière fenêtre se ferme.

## Hors périmètre (pour l'instant)

- **Le texte des Blueprints pour le reviewer IA** (pseudo-code avant/après, diff unifié dans le pipeline existant). Décisions déjà prises : c'est l'app qui produirait le texte, par un convertisseur générique motif → commande ; le reviewer reste en lecture seule sans MCP. Points ouverts, à griller : exporter la version « avant » (ni Monolith ni `pz-ue-blueprint-reader` n'ouvrent un `.uasset` hors de `Content`), coût de démarrage (~1 min par commandlet), taille du pseudo-code face à la limite de 60 000 caractères. Abandonné si trop coûteux.
- Les commentaires ancrés sur un nœud de graphe : un `.uasset` se commente au niveau du fichier, en citant le nœud dans le texte.
- La détection automatique du moteur Unreal.
- Le bouton ailleurs que dans la fenêtre de review.

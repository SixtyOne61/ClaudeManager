# Le diff d'un asset Unreal s'ouvre dans l'éditeur déjà lancé, quand l'outil le demande explicitement

Avec l'ADR 0006, ouvrir le diff d'un `.uasset` lance `UnrealEditor.exe -diff` : un éditeur complet, environ une minute, même quand l'éditeur du projet est déjà ouvert. L'ADR renvoyait la réutilisation de cet éditeur à un script côté projet.

Claude Manager s'en charge lui-même, mais seulement sur demande : un outil de diff externe a une **méthode**. `command` (par défaut) reste la commande générique. `unrealEditor` passe d'abord par l'éditeur Unreal ouvert sur le projet du fichier, par le Python Remote Execution du plugin PythonScriptPlugin. Le diff s'ouvre alors en une seconde environ. Si aucun éditeur ne répond, la commande de l'outil sert de repli (`-diff`) ; sans commande, l'app le dit.

L'app reste générique pour tout le reste : la seule chose qu'elle sait d'Unreal est cette méthode, choisie explicitement pour un motif.

## Fonctionnement vérifié (UE 5.7 de Powerz)

- Découverte en UDP multicast `239.0.0.1:6766` sur l'interface locale : `ping`, puis `pong` de chaque éditeur avec son `project_root`. L'app garde l'éditeur dont le dossier de projet contient le fichier.
- Connexion de commande : `open_connection` avec un port TCP local que l'éditeur rejoint, puis `command` (`ExecuteFile`, script de plusieurs instructions) et `command_result`.
- Le script (`vcs/unreal_diff.py`) copie la version de base sous `Saved/Diff/` (monté en `/Temp/Diff/`), la charge avec `unreal.load_package` comme le fait le mode `-diff` (`FMergeAsset::Load`, `LOAD_None`), puis appelle `AssetTools.diff_assets` : la même fenêtre que « Diff against Depot ».

## Options écartées

- **Un script côté projet** (piste de l'ADR 0006) : il faudrait le distribuer et l'installer sur chaque poste, avec un Python, pour une seule commande. Et l'app ne pourrait pas expliquer pourquoi l'éditeur n'a pas répondu.
- **Détecter Unreal tout seul** (un `.uproject` dans le projet) : l'app deviendrait liée à un moteur sans qu'on l'ait demandé. La méthode doit être choisie.
- **`AssetTools.diff_against_depot`** : il compare à la révision de tête du dépôt, pas à `#have` ni à la base git de la review.

## Conséquences

- Remote Execution est désactivé par défaut dans Unreal : il faut l'activer (Project Settings > Plugins > Python, ou `bRemoteExecution=True` dans `Config/UserEngine.ini`, hors Perforce).
- Dans l'éditeur ouvert, la version « après » est celle que l'éditeur a en mémoire, modifications non sauvegardées comprises ; avec `-diff`, c'est le fichier du disque.
- L'ancienne version reste chargée dans l'éditeur (paquet `/Temp/Diff/…`) jusqu'à son ramasse-miettes ; sa copie sous `Saved/Diff/` n'est pas supprimée par l'app, comme pour `-diff` et « Diff against Depot ».
- La découverte attend au plus 2 s : sans éditeur ouvert, le repli `-diff` démarre 2 s plus tard qu'avant.

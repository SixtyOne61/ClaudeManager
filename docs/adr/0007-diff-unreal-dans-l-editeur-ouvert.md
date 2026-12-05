# Le diff d'un asset Unreal s'ouvre dans l'éditeur déjà lancé, quand la commande de l'outil lance UnrealEditor

Avec l'ADR 0006, ouvrir le diff d'un `.uasset` lance `UnrealEditor.exe -diff` : un éditeur complet, environ une minute, même quand l'éditeur du projet est déjà ouvert. L'ADR renvoyait la réutilisation de cet éditeur à un script côté projet.

Claude Manager s'en charge lui-même, quand la commande de l'outil lance l'éditeur Unreal (programme `UnrealEditor…`, voir `config::opens_unreal_editor`). Il passe alors d'abord par l'éditeur Unreal ouvert sur le projet du fichier, par le Python Remote Execution du plugin PythonScriptPlugin. Le diff s'ouvre en une seconde environ. Si aucun éditeur ne répond, la commande de l'outil est lancée (`-diff`). Les autres commandes sont lancées directement.

L'app reste générique pour tout le reste : la seule chose qu'elle sait d'Unreal est ce raccourci, déclenché par une commande qui nomme déjà l'éditeur.

**Révision (v0.15.3).** La première version demandait de choisir une **méthode** par outil (`command` ou `unrealEditor`, avec une commande de repli facultative). Ce choix n'apportait rien : avec une commande UnrealEditor, on veut toujours l'éditeur ouvert d'abord, et avec une autre commande, l'essai ne fait que retarder l'ouverture de 2 s. Le menu prêtait aussi à confusion (« Éditeur Unreal ouvert » se lisait comme une condition). L'ancien champ `method` est ignoré à la lecture de la config.

## Fonctionnement vérifié (UE 5.7 de Powerz)

- Découverte en UDP multicast `239.0.0.1:6766` sur l'interface locale : `ping`, puis `pong` de chaque éditeur avec son `project_root`. L'app garde l'éditeur dont le dossier de projet contient le fichier.
- Connexion de commande : `open_connection` avec un port TCP local que l'éditeur rejoint, puis `command` (`ExecuteFile`, script de plusieurs instructions) et `command_result`.
- Le script (`vcs/unreal_diff.py`) copie la version de base sous `Saved/Diff/` (monté en `/Temp/Diff/`), la charge avec `unreal.load_package` comme le fait le mode `-diff` (`FMergeAsset::Load`, `LOAD_None`), puis appelle `AssetTools.diff_assets` : la même fenêtre que « Diff against Depot ».

## Options écartées

- **Un script côté projet** (piste de l'ADR 0006) : il faudrait le distribuer et l'installer sur chaque poste, avec un Python, pour une seule commande. Et l'app ne pourrait pas expliquer pourquoi l'éditeur n'a pas répondu.
- **Détecter Unreal tout seul** (un `.uproject` dans le projet) : l'app deviendrait liée à un moteur sans qu'on l'ait demandé. C'est la commande de l'outil, écrite par l'utilisateur, qui le demande.
- **Une méthode choisie par outil** (première version) : voir la révision ci-dessus.
- **`AssetTools.diff_against_depot`** : il compare à la révision de tête du dépôt, pas à `#have` ni à la base git de la review.

## Conséquences

- Remote Execution est désactivé par défaut dans Unreal : il faut l'activer (Project Settings > Plugins > Python, ou `bRemoteExecution=True` dans `Config/UserEngine.ini`, hors Perforce).
- Dans l'éditeur ouvert, la version « après » est celle que l'éditeur a en mémoire, modifications non sauvegardées comprises ; avec `-diff`, c'est le fichier du disque.
- L'ancienne version reste chargée dans l'éditeur (paquet `/Temp/Diff/…`) jusqu'à son ramasse-miettes ; sa copie sous `Saved/Diff/` n'est pas supprimée par l'app, comme pour `-diff` et « Diff against Depot ».
- La découverte attend au plus 2 s : sans éditeur ouvert, le repli `-diff` démarre 2 s plus tard qu'avant.

# Claude Manager

> **English** — Claude Manager is a Windows and macOS desktop app for working with **Claude Code**: chat with the agent right in the app, on the same conversations as Claude Desktop and the terminal, and organize projects and conversations your own way (categories, sections, colors, hubs, search). The interface is available in English and French (it follows your system language; change it in *Settings > Language*). Install it from the [latest release](https://github.com/SixtyOne61/ClaudeManager/releases/latest); you need Claude Code installed (the `claude` command must work in a terminal) and a Claude subscription. The rest of this README is in French.

Application de bureau Windows et macOS pour travailler avec **Claude Code** : on discute avec l'agent directement dans l'app, sur les mêmes conversations que Claude Desktop et le terminal, avec en plus une organisation à soi.

- **Discuter dans l'app** : chaque conversation s'ouvre dans un onglet. L'app affiche les messages et les actions de l'agent ; le vrai Claude Code tourne dans un terminal intégré, qui apparaît quand il faut valider quelque chose (permission, question, confiance dans un dossier).
- **Organiser** : catégories de projets, sections de conversations dans chaque projet, couleurs pour les catégories, projets, sections et conversations, glisser-déposer, archives et Corbeille.
- **Suivre** : une pastille indique l'état de chaque conversation (*en cours*, *action requise*, *à toi*), avec des compteurs sur les projets et les catégories.
- **Retrouver** : recherche dans le contenu de toutes les conversations, archives comprises.

Vocabulaire : [GLOSSARY.md](GLOSSARY.md). Choix d'architecture : [docs/adr](docs/adr).

## Installation

Dans tous les cas, installer d'abord **Claude Code** (la commande `claude` doit fonctionner dans un terminal) et disposer d'un abonnement Claude pour s'y connecter.

### Windows

1. Télécharger `Claude.Manager_<version>_x64-setup.exe` depuis la [dernière release](https://github.com/SixtyOne61/ClaudeManager/releases/latest), puis le lancer.
2. Windows SmartScreen peut afficher « Windows a protégé votre ordinateur », car l'exécutable n'est pas signé avec un certificat de code. Cliquer sur **Informations complémentaires**, puis **Exécuter quand même**.

### macOS (11 Big Sur ou plus récent, Intel ou Apple Silicon)

1. Télécharger `Claude.Manager_<version>_universal.dmg` depuis la [dernière release](https://github.com/SixtyOne61/ClaudeManager/releases/latest), l'ouvrir, puis glisser **Claude Manager** dans **Applications**.
2. Au premier lancement, macOS refuse d'ouvrir l'app, car elle n'est pas notarisée par Apple. Ouvrir **Réglages Système > Confidentialité et sécurité**, puis cliquer sur **Ouvrir quand même** en face de « Claude Manager ». Cette étape n'est demandée qu'une fois.
3. Si macOS indique plutôt que l'app « est endommagée », retirer la mise en quarantaine dans le Terminal, puis relancer l'app :

   ```sh
   xattr -dr com.apple.quarantine "/Applications/Claude Manager.app"
   ```

4. La première fois que vous ouvrez un terminal externe, macOS demande d'autoriser Claude Manager à contrôler **Terminal** (ou **iTerm**) : accepter.

Les mises à jour suivantes se font depuis l'app (**Vérifier les mises à jour**, voir plus bas).

## Connexion et confidentialité

L'app lance le binaire `claude` officiel, tel qu'Anthropic le fournit, dans un terminal intégré : vous vous y connectez avec votre propre abonnement. Claude Manager ne lit, ne stocke ni ne transmet jamais vos identifiants, n'utilise ni l'Agent SDK ni de clé d'API, et ne répond jamais à une demande de permission à votre place (voir [ADR 0001](docs/adr/0001-terminal-integre-plutot-que-agent-sdk.md)).

Il ne modifie ni vos réglages de Claude Code (`settings.json`) ni `~/.claude.json`.

**Compte** (*Réglages › Compte*) : l'app affiche le compte avec lequel Claude Code est connecté (e-mail, organisation, offre), tel que `claude auth status` le donne. **Se connecter** ouvre une fenêtre qui lance `claude auth login` (abonnement Claude, Anthropic Console ou SSO) : elle propose d'ouvrir ou de copier le lien de connexion, et un champ pour coller le code si le navigateur en affiche un ; le vrai terminal reste accessible (**Afficher le terminal**). **Se déconnecter** lance `claude auth logout`, après confirmation : la déconnexion vaut pour Claude Code partout (terminal, Claude Desktop). Quand Claude Code n'est pas connecté, un bandeau **Non connecté · Se connecter** apparaît en bas de la barre latérale. Les deux actions sont aussi dans la palette de commandes. Les identifiants restent gérés par Claude Code seul.

Tout est local. La seule connexion réseau de l'app est la vérification des mises à jour, et elle n'a lieu que si vous cliquez sur **Vérifier les mises à jour** (voir plus bas). La fenêtre elle-même n'a aucun accès réseau (sa politique de sécurité l'interdit). Claude Code, lui, se connecte à Anthropic comme d'habitude.

Prérequis : Claude Code installé (`claude` dans le `PATH`).

## Fonctionnement

| Quoi | Où |
| --- | --- |
| Projets et conversations (écrits par Claude Code) | `%USERPROFILE%\.claude\projects\<chemin-encodé>\<session-id>.jsonl` (ou `%CLAUDE_CONFIG_DIR%\projects`) |
| Catégories, sections, couleurs, noms d'affichage, liste des archives, projets archivés | `%APPDATA%\claude-manager\config.json` |
| Hooks de suivi d'état et ligne d'état, passés à Claude Code avec `--settings` | `%APPDATA%\claude-manager\hooks-settings.json` |
| État de chaque conversation (écrit par les hooks) | `%APPDATA%\claude-manager\state\<session-id>.json` |
| Brouillon de chaque conversation (texte pas encore envoyé) | `%APPDATA%\claude-manager\drafts\<session-id>.json` |
| Limites d'utilisation du forfait (écrites par la ligne d'état) | `%APPDATA%\claude-manager\limits.json` |
| Cache des résumés de conversations (supprimable sans risque) | `%APPDATA%\claude-manager\cache.json` |
| Dossier de travail des conversations hors projet (créé au premier usage) | `%APPDATA%\claude-manager\no-project\` |
| Journaux de plantage (les 10 derniers de l'app et de chaque sous-commande, jamais envoyés) | `%APPDATA%\claude-manager\crashes\` |
| Conversations archivées | `%APPDATA%\claude-manager\archive\<projet>\` |

Sous macOS, `%USERPROFILE%` correspond à `~` et `%APPDATA%\claude-manager` à `~/Library/Application Support/claude-manager`. L'exécutable s'appelle `claude-manager` (sans `.exe`).

Une app lancée depuis le Finder ou le Dock ne reçoit pas le `PATH` de votre shell. Au démarrage, Claude Manager le demande donc à votre shell de connexion (`$SHELL -ilc`), puis y ajoute `~/.local/bin`, `/opt/homebrew/bin` et `/usr/local/bin`. `claude` et les outils qu'il lance sont ainsi trouvés comme dans un terminal.

- **Chemin du projet** : le nom du dossier dans `.claude\projects` est le chemin avec chaque caractère non alphanumérique remplacé par `-`, ce qui est irréversible. Le vrai chemin est lu dans le champ `cwd` des messages.
- **Worktrees** : une conversation lancée dans `<projet>\.claude\worktrees\<nom>` est rangée sous son projet, avec un badge « worktree » (« worktree supprimé » si le dossier n'existe plus).
- **Titre d'une conversation**, par ordre de priorité : le titre donné à la session (`custom-title`, celui de l'appli Claude ou de `/rename`), le titre généré (`ai-title`), puis le premier message de l'utilisateur.
- **Nombre de messages** : messages texte de l'utilisateur, plus réponses de l'assistant (une réponse découpée sur plusieurs lignes compte pour une). Les sous-agents et résultats d'outils ne sont pas comptés.
- **Lignes corrompues ou incomplètes** : elles sont ignorées, et leur nombre est signalé sur la conversation concernée.
- **Rafraîchissement** : le dossier `.claude\projects` est surveillé, et la liste se met à jour seule environ 1,5 s après un changement. Le bouton ⟳ force une relecture.
- **État des conversations** : chaque conversation lancée dans l'app reçoit, par `--settings`, des hooks qui appellent `claude-manager.exe hook`. Cette commande écrit l'état dans le dossier `state\`, que l'app surveille. Les hooks que vous avez configurés continuent de fonctionner. Une conversation sans terminal ouvert est *terminée*.
- **Limites d'utilisation** (bas de la barre latérale) : fenêtre de 5 heures et fenêtre hebdomadaire, en pourcentage, avec l'heure de remise à zéro (orange au-delà de 80 %, rouge à partir de 95 %). Le même fichier `--settings` déclare une [ligne d'état](https://code.claude.com/docs/en/statusline) `claude-manager.exe statusline` : Claude Code lui passe, après chaque réponse, les champs `rate_limits.five_hour` et `rate_limits.seven_day` (abonnements Pro, Max et Ultra seulement). La commande les enregistre dans `limits.json`, que l'app surveille. Aucune requête réseau : les chiffres ne bougent que pendant qu'une conversation tourne dans l'app. Si vous avez votre propre ligne d'état (`statusLine` dans `~/.claude/settings.json` ou dans le projet), elle est relancée avec la même entrée et s'affiche comme d'habitude (2 s au plus) ; sinon une ligne courte « modèle · contexte » s'affiche. Une ligne d'état passe par un shell (Git Bash ou PowerShell) : l'app ajoute son dossier au `PATH` de `claude` pour que la commande n'ait besoin ni de chemin ni de guillemets.

### Actions

- **Clic sur une conversation**, ou **Reprendre** : ouvre la conversation dans un onglet de l'app (`claude --resume <id>` dans le terminal intégré). Si elle a été modifiée il y a moins de 2 minutes, l'app prévient qu'elle est peut-être ouverte dans Desktop ou dans un autre terminal.
- **Ouvrir dans un terminal externe** : Windows Terminal (sinon PowerShell) ; sous macOS, iTerm2 s'il est installé, sinon Terminal.
- **Nouvelle conversation** : démarre `claude --session-id <id>` dans l'app. Le bouton **+** d'une section crée la conversation dans cette section. L'option **Dans un nouveau worktree** (`claude -w`) est proposée pour un projet sous git.
- **Hors projet** (en haut de la barre latérale) : les conversations sans rapport avec un projet. Le bouton **+**, ou « Nouvelle conversation hors projet » dans la palette, en démarre une. Elles tournent toutes dans un même dossier de l'app : Claude Code ne demande qu'une fois d'y faire confiance. Sections, couleurs, recherche, archives, hand off et futurs prompts marchent comme dans un projet ; il n'y a ni worktree, ni Chantier, ni review, ni vérifications proposées.
- **Sections** : créer, renommer, colorer, replier, réordonner ; glisser une conversation dans une section. La section par défaut (« Général ») reçoit les conversations non rangées : elle se renomme et se déplace, mais ne se supprime pas. Supprimer une autre section renvoie ses conversations dans la section par défaut. Une case dans l'en-tête sélectionne toutes les conversations d'une section.
- **Rechercher partout** (Ctrl+Maj+F, ⌘+Maj+F sur Mac) : cherche dans vos messages et dans les réponses de l'agent, sans les résultats d'outils, sans tenir compte des majuscules ni des accents.
- **Raccourcis des onglets** : Ctrl+Tab et Ctrl+Maj+Tab passent à l'onglet suivant ou précédent, dans l'ordre affiché (vue principale comprise) ; Ctrl+Maj+W ferme l'onglet affiché, avec la confirmation habituelle si l'agent travaille ; Ctrl+Maj+N démarre une conversation dans le projet courant. Sur Mac : Ctrl+Tab, Ctrl+Maj+Tab, ⌘+Maj+W et ⌘+Maj+N. Ils marchent aussi quand le terminal a le focus, mais pas par-dessus une boîte de dialogue ; Ctrl+W et Ctrl+N restent au terminal.
- **Skills** (menu **…** de la barre latérale, ou palette) : les skills et commandes trouvés sur le PC, groupés par origine (personnel, projet choisi, plugins activés), avec recherche, description et contenu mis en forme. Un skill masqué par un autre du même nom est signalé. **Ouvrir le fichier** et **Ouvrir le dossier** ; l'app ne les modifie pas.
- **Palette de commandes** (Ctrl+K, ⌘K sur Mac) : une recherche floue au centre de l'écran pour ouvrir une conversation (celles ouvertes en onglet d'abord, puis les plus récentes), afficher un projet ou lancer une action : nouvelle conversation dans le projet courant ou hors projet, rechercher partout, changer d'onglet, fermer ou exporter l'onglet affiché, voir ses Changements, réglages, archives, usage, skills, ajouter un projet, vérifier les mises à jour. ↑ ↓ pour choisir, Entrée pour lancer, Échap pour fermer.
- **Archiver** : déplace le `.jsonl` et son dossier compagnon (`<id>\` : sous-agents, résultats d'outils) vers le dossier d'archive. Un manifeste `<id>.archive.json` est écrit à côté, et la vue **Archives** permet de restaurer. La conversation garde sa section et sa couleur.
- **Archives anciennes à la Corbeille** : une conversation archivée depuis plus de 15 jours part automatiquement dans la Corbeille, d'où elle reste récupérable ; un projet ou un hub archivé depuis plus de 15 jours qui n'a plus de conversation archivée disparaît des Archives (son dossier n'est pas touché). Vérifié au démarrage puis toutes les heures. Le délai se règle, ou se coupe, dans **Réglages › Affichage**.
- **Archiver le projet** (en-tête du projet) : archive toutes ses conversations, worktrees compris, puis masque le projet de la barre latérale. Il garde sa catégorie, sa couleur et ses sections, et son dossier n'est pas touché. Si une conversation ne peut pas être archivée (ignorée ou en erreur), le projet ne l'est pas. Les onglets ouverts du projet doivent d'abord être fermés. **Restaurer le projet**, dans la vue **Archives**, remet en place les conversations archivées avec lui. Restaurer seule l'une d'elles, ou démarrer une nouvelle conversation dans ce dossier depuis Claude Desktop ou un terminal, fait aussi revenir le projet.
- **Supprimer** : envoie le fichier et son dossier dans la **Corbeille** (de Windows ou de macOS), après confirmation. Ils restent récupérables.
- Ces deux actions demandent une confirmation supplémentaire si la conversation a été modifiée il y a moins de 2 minutes (elle est peut-être encore ouverte).
- **Liens des réponses** : un lien `http(s)` s'ouvre dans le navigateur par défaut (c'est le navigateur qui se connecte, pas l'app). Les autres liens ne sont pas suivis.
- **Commandes proposées** : un bloc de code `bash`/`sh`/`console`, `powershell`/`ps1` ou `cmd`/`bat` d'une réponse a un bouton **▶**. Il exécute le bloc dans le dossier de la conversation, dans un petit terminal intégré qui se déplie sous le bloc (Arrêter, Relancer, Fermer). **Clic droit sur ▶**, ou le bouton fenêtre à côté, ouvre plutôt un terminal externe (Windows Terminal, sinon une console), qui reste ouvert ensuite. Rien ne s'exécute sans ce clic. Le bloc est écrit dans un script temporaire (`%TEMP%\claude-manager-run`, vidé après 24 h) et lancé avec PowerShell 7 s'il est installé (sinon Windows PowerShell), `cmd`, ou le Bash de Git pour Windows. Pour un bloc `console`, seules les lignes `$ …` sont exécutées. Sous macOS, les blocs `bash` passent par `/bin/bash` et s'ouvrent en externe dans iTerm2 ou Terminal ; un bloc PowerShell demande `pwsh`, et un bloc `cmd` n'est pas exécutable.
- **Séries de questions** (skill *grilling*, format `❓ **Q1** - **Titre** : …` puis `➡️ recommandation`) : la réponse de Claude s'affiche en cartes, une par question. Tant qu'elle attend sa réponse, un formulaire remplace la zone de saisie : pour chaque question, **D'accord** (accepte la recommandation), **Non** (précision facultative) ou **Autre réponse**, plus un commentaire général. **Envoyer** (Ctrl+Entrée) n'est possible qu'une fois chaque question répondue, et envoie une ligne par question (`Q1 — Titre : Oui`). Dans ce message, chaque pastille **Q1** ramène à sa question. **Répondre en texte libre** revient à la zone de saisie habituelle. Les réponses commencées sont gardées tant que l'app est ouverte.
- **Vérifications de fin de tour** : quand Claude finit un tour qui a modifié du code, l'app lance elle-même les tests ou le build du projet, sans dépenser de jeton. Le résultat s'affiche dans la conversation ; en cas d'échec, **Envoyer les erreurs à Claude** lui transmet la fin de la sortie. L'app peut aussi les envoyer elle-même et relancer les vérifications après chaque correction : cette **correction automatique**, coupée par défaut, s'active par projet dans **Réglages › Vérifications** (option **Envoyer les erreurs à Claude automatiquement**). Elle consomme des jetons sans clic, s'arrête après 2 envois au plus (réglable de 1 à 5) ou sur **Interrompre**, et une seule notification vous prévient, une fois les vérifications et les corrections finies. Au premier tour qui modifie du code dans un projet, l'app propose les commandes qu'elle a trouvées (fichiers du projet, commandes déjà lancées par Claude) : **Activer** lance celles que vous laissez cochées, **Ignorer** ne le repropose plus pour ce projet. Rien n'est lancé sans cet accord. Si le projet change ensuite (nouveau script, script modifié ou disparu), l'app propose la mise à jour, et ne lance plus une commande dont le script a changé tant que vous ne l'avez pas validée de nouveau. Si elle ne trouve rien, **Demander à Claude** ouvre une conversation qui cherche les commandes (elle consomme des jetons). La liste se modifie par projet dans **Réglages › Vérifications**.
- **Changements** : tout ce qu'une conversation a modifié, à tout moment, dans sa propre fenêtre. Clic droit sur la conversation ou sur son onglet, ou palette ; dans un dossier sous git ou Perforce. En git, une ligne sous chaque réponse résume ce que le tour a modifié (« 5 fichiers modifiés · +120 −30 »), et **Voir** ouvre la fenêtre sur ce tour. **Étendue** montre toute la conversation (depuis son premier tour suivi) ou un seul tour. Le diff s'affiche comme dans une review (unifié ou côte à côte, code coloré, blancs ignorés, fichier entier, outil de diff externe du projet) et se rafraîchit à la fin de chaque tour. Les fichiers que les outils d'édition de Claude n'ont pas touchés (commande shell, autre conversation, vous) sont à part, dans **Origine incertaine**. En Perforce, la fenêtre montre toute la conversation, sans choix du tour : les fichiers modifiés par les outils d'édition et ceux de sa changelist (pour un ticket du Chantier, son seul travail), avec l'encart **Hors changelist** pour y ajouter un fichier modifié par le shell. Le **+** dans la marge d'une ligne (Maj+clic pour une plage) ou **Commenter le fichier** ouvre un fil de commentaire : il est envoyé à la conversation dès qu'elle est libre (fermée ou en veille, elle est relancée), et la réponse s'affiche sur place. Un fil tient sur une ligne, un clic le déplie, et un trait dans la marge couvre les lignes d'un fil ouvert ; dans une review, les fils bloquants encore ouverts sont dépliés d'office, et la liste des fils ouverts, les plus importants d'abord, est au-dessus des fichiers : un clic y mène, **N** et **P** passent au suivant et au précédent. Le fil suit ses lignes, devient obsolète si son code disparaît, et vous seul le résolvez. Ces fils sont séparés de ceux d'une review ; on ne peut pas commenter pendant sa boucle automatique. Pour toute la conversation, la case **Lu** de chaque fichier le replie et reste cochée après fermeture ; si son diff change ensuite, elle se décoche et le fichier porte « Modifié depuis ta lecture ». La touche **L** marque le fichier affiché et passe au suivant pas encore lu. Les fichiers sont rangés pour la lecture : code, tests, puis documentation et configuration. Les fichiers de lock, le code généré (`@generated` ou `DO NOT EDIT` dans un commentaire des premières lignes, `linguist-generated` dans `.gitattributes`) et les changements de blancs seuls sont repliés d'office, avec la raison ; ils restent dans la liste et les totaux, et un clic les déplie. Une review range et replie ses fichiers de la même façon, sauf un fichier qui porte un fil ouvert, qui reste déplié. Elle a aussi la case **Lu**, la touche **L** et « Modifié depuis ta lecture » : ses marques sont séparées de celles des Changements, disparaissent avec la review, et **Approuver** n'en dépend pas. **Raison**, dans l'en-tête d'un bloc, montre ce que vous aviez demandé et ce que Claude a écrit juste avant la modification, sans consommer de jetons, avec un lien vers ce passage de la conversation ; si le bloc a été modifié plusieurs fois, la plus récente vient d'abord. Pour un changement fait par une commande shell, seule la demande du tour est affichée (en git seulement), et rien si le tour est inconnu. **Pourquoi ?**, au même endroit, pose la question à la conversation dans un fil, en lui demandant de ne modifier aucun fichier ; cette question consomme des jetons, et un second clic sur le même bloc rouvre son fil. Rien n'est commité, poussé ni soumis depuis cette fenêtre.
- **Onglets regroupés** : en haut de l'écran, les onglets des conversations ouvertes sont rangés côte à côte par hub, sinon par projet, avec un liseré de sa couleur (sinon de celle de sa catégorie) en haut de l'onglet. Un groupe se déplace d'un bloc en le faisant glisser. Se désactive dans **Réglages › Affichage** ; chaque onglet se déplace alors seul.
- **Fermer un onglet ou l'app** ne demande confirmation que si un agent travaille ou qu'une action attend ta permission. Les conversations restent enregistrées.
- **Onglets rouverts au démarrage** : les onglets reviennent dans le même ordre, avec le même onglet affiché. Lui seul relance Claude Code ; les autres sont en veille jusqu'à ce qu'on les affiche. Aucun message n'est envoyé. Une conversation supprimée, archivée, sans message ou dont le dossier a disparu n'est pas rouverte. Se désactive dans **Réglages › Affichage**.
- **Taille du texte du terminal** : de 10 à 20 pixels (13 par défaut), dans les réglages (onglet *Affichage*). Appliquée tout de suite aux terminaux intégrés ouverts, ou à la fermeture de la carte de permission ou de questions affichée. Dans une petite fenêtre, un texte agrandi est réduit si Claude Code manque de place.
- **Hand off relu** : dans les réglages (onglet *Hand off*, désactivé par défaut), le résumé de passation s'affiche, modifiable, avant la création de la suite. « Annuler » ne crée et n'archive rien. Une conversation de la file du Chantier ne s'arrête jamais sur cette étape.
- **Brouillons** : un message commencé et pas envoyé, avec ses pièces jointes, est gardé par conversation : on le retrouve en rouvrant l'onglet ou l'app. Il est effacé à l'envoi ou quand on vide la zone de saisie, et supprimé avec la conversation. Une pièce jointe disparue entre-temps est retirée et signalée.
- **Nouveau projet** : choisissez un dossier ; la fenêtre de sélection Windows permet aussi d'en créer un. Choisissez ensuite une catégorie.
- Les projets situés dans `AppData\Local\Temp` sont masqués par défaut (case à cocher en bas de la barre latérale).

## Développement

Prérequis : [Node.js](https://nodejs.org) 20+, [Rust](https://rustup.rs) (stable, MSVC), Visual Studio Build Tools (C++) et WebView2 (fourni avec Windows 11).

```powershell
npm install
```

Lancer l'application en mode développement (rechargement à chaud) :

```powershell
npm run tauri dev
```

Travailler uniquement l'interface dans un navigateur, avec des données fictives (aucune lecture de `.claude`) :

```powershell
npm run dev
```

Puis ouvrir http://localhost:1420.

Tests du backend Rust :

```powershell
cd src-tauri; cargo test
```

À chaque push et pull request, `.github/workflows/ci.yml` lance sous Windows `tsc`, `npm test`, `npm run i18n:check`, `npm run knip`, `cargo clippy` (aucun avertissement accepté) et `cargo test`. Les tests Rust marqués `#[ignore]` lisent de vraies données ou demandent un outil installé (serveur Perforce, éditeur Unreal…) : ils ne se lancent qu'à la main, comme dans l'exemple suivant.

Lire vos vraies sessions et afficher un résumé (temps de lecture, titres) :

```powershell
cd src-tauri; cargo test --release real_scan -- --ignored --nocapture
```

## Générer le .exe

```powershell
npm run tauri build
```

Ce que produit la commande :

- l'exécutable : `src-tauri\target\release\claude-manager.exe`
- l'installateur : `src-tauri\target\release\bundle\nsis\Claude Manager_<version>_x64-setup.exe` (installation pour l'utilisateur courant, sans droits administrateur)
- sa signature `.sig`, utilisée par le module de mise à jour

La signature exige la clé privée dans l'environnement, sinon la compilation échoue :

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content -Raw "$HOME\.tauri\claude-manager.key"; $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = Read-Host "Mot de passe de la clé"
```

Installer un nouveau `setup.exe` par-dessus l'ancien met l'application à jour ; les données de `%APPDATA%\claude-manager` sont conservées.

### Sous macOS

Prérequis : Node.js 20+, Rust stable et les outils en ligne de commande de Xcode (`xcode-select --install`).

```sh
npm install
npm run tauri build
```

La commande produit `src-tauri/target/release/bundle/macos/Claude Manager.app` et un `.dmg` dans `bundle/dmg/`. Pour un binaire universel (Intel et Apple Silicon), comme dans les releases : `rustup target add aarch64-apple-darwin x86_64-apple-darwin`, puis `npm run tauri build -- --target universal-apple-darwin`. L'app est signée « ad hoc » (`signingIdentity: "-"`), sans compte Apple Developer.

## Mises à jour

Le bouton **Vérifier les mises à jour** (bas de la barre latérale) lit `latest.json` dans la dernière release GitHub publiée. Si une version plus récente existe, il demande avant de la télécharger. L'installateur téléchargé est vérifié avec la clé publique inscrite dans `tauri.conf.json`, puis installé : l'application se ferme et se relance.

### Mise en place (une seule fois)

1. Générer la paire de clés de signature et choisir un mot de passe :

   ```powershell
   npm run tauri signer generate -- -w "$HOME\.tauri\claude-manager.key"
   ```

   Gardez la clé privée (`claude-manager.key`) et son mot de passe en lieu sûr. **Si vous les perdez, les installations existantes ne pourront plus se mettre à jour.** Ne les commitez jamais.
2. Copier le contenu de `claude-manager.key.pub` dans `plugins.updater.pubkey` de `src-tauri/tauri.conf.json`.
3. Sur GitHub, dans *Settings > Secrets and variables > Actions*, créer les secrets `TAURI_SIGNING_PRIVATE_KEY` (contenu de `claude-manager.key`) et `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

### Publier une version

Le skill Claude Code `/release` (`.claude/skills/release/`) fait toutes ces étapes, notes comprises.

1. Changer la version dans `src-tauri/Cargo.toml` : c'est la seule source, `tauri.conf.json` n'en a plus. Mettre `package.json` à la même valeur par cohérence.
2. Écrire les notes de version dans `docs/releases/vX.Y.Z.md`. Elles deviennent le texte de la release et s'affichent, en texte brut, dans la fenêtre « Mise à jour disponible » de l'app : pas de Markdown (`**`, `#`), seulement des titres sur leur propre ligne et des puces `- `.
3. Commiter, puis créer et pousser le tag correspondant :

   ```powershell
   git tag v0.2.0; git push origin v0.2.0
   ```

4. Le workflow `.github/workflows/release.yml` refait les contrôles de `ci.yml` et s'arrête s'ils échouent, puis compile, signe et crée une release **en brouillon** avec ces notes. Relisez-la, puis publiez-la. Les utilisateurs la verront à leur prochaine vérification.

## Structure du code

```
src/                      Interface React + TypeScript
  App.tsx                 État global, onglets, lancements, boîtes de dialogue
  actions/                Actions sorties d'App : projets et catégories, archives et Corbeille, hand off
  api.ts                  Types et appels au backend
  pty.ts                  Terminal intégré : appels au backend et évènements
  runner.ts               Commandes ▶ des blocs de code (terminal intégré ou externe)
  activity.ts             État des conversations (pastilles, compteurs)
  sections.ts             Sections et couleurs des conversations
  util.ts                 Couleurs (contraste automatique), dates, noms
  tabShortcuts.ts         Raccourcis clavier des onglets
  palette.ts              Palette de commandes : classement flou
  devMock.ts              Faux backend pour `npm run dev` dans un navigateur (faux terminal compris)
  components/
    Sidebar.tsx           Catégories et projets, glisser-déposer (dnd-kit)
    ProjectView.tsx       Conversations d'un projet, sections, recherche
    TerminalTabs.tsx      Onglets des conversations ouvertes
    TerminalView.tsx      Terminal intégré (xterm.js)
    CodeRunner.tsx        Bouton ▶ d'un bloc de commande et son terminal déplié
    Activity.tsx          Pastille d'activité et compteurs
    GlobalSearch.tsx      Recherche dans toutes les conversations
    CommandPalette.tsx    Palette de commandes (Ctrl+K)
    ArchivesView.tsx      Archives
    SkillsView.tsx        Skills trouvés sur disque (consultation)
    ColorPicker.tsx       Sélecteur de couleur
    UpdateButton.tsx      Vérification et installation des mises à jour
    Dialogs.tsx           Saisie de texte, nouveau projet
src-tauri/src/            Backend Rust
  sessions.rs             Lecture tolérante d'un .jsonl (titre, dates, nombre de messages)
  scanner.rs              Parcours de .claude\projects, cache, lecture parallèle
  worktrees.rs            Conversations de worktree rangées sous leur projet
  search.rs               Recherche dans le contenu
  pty.rs                  Terminal intégré (ConPTY) et arguments de `claude`
  run.rs                  Commandes proposées par l'agent : scripts temporaires, shells
  activity.rs             Hooks de suivi d'état, sous-commande `claude-manager.exe hook`
  config.rs               config.json (écriture atomique, migrations)
  actions.rs              Terminal externe, archivage, restauration, Corbeille
  lib.rs                  Commandes Tauri et surveillance des dossiers
  main.rs                 Point d'entrée (et sous-commande `hook`)
```

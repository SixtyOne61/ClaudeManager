# Le téléphone passe par une webapp servie par l'app, à travers Tailscale, et la fenêtre du PC garde la logique

On veut suivre, débloquer et lancer des conversations depuis un téléphone, y compris en 4G, avec l'organisation de Claude Manager (projets, sections, futurs prompts, Chantier). Voir [la spec](../../.scratch/telephone/spec.md).

## Décision

- **Une webapp mobile servie par Claude Manager**, dans un module *Téléphone* désactivé par défaut. C'est une interface séparée de celle du PC, dans le même dépôt, qui réutilise l'affichage des conversations, les cartes et les traductions.
- **Tailscale pour le réseau.** Le serveur n'écoute que sur `127.0.0.1` ; Tailscale le relie au téléphone et fournit l'adresse HTTPS, sans laquelle ni l'installation de la webapp ni les notifications ne marchent. Rien n'est exposé sur Internet.
- **Être sur le réseau Tailscale ne suffit pas** : chaque téléphone est appairé depuis le PC, confirmé d'un clic, lié à son compte Tailscale, et révocable.
- **La fenêtre du PC garde la logique** qu'elle porte aujourd'hui (lecture de l'écran du terminal, réponses aux cartes, file de tickets, hand off). Le téléphone ne parle qu'au cœur Rust, qui répond lui-même ou transmet à la fenêtre. Cette logique pourra donc passer plus tard dans le cœur sans toucher à la webapp.
- **Un appui sur le téléphone vaut un clic au PC** (ADR 0002 et 0008) : toutes les options d'une permission sont proposées, et l'app ne répond jamais d'elle-même.

L'ADR 0001 reste vrai : c'est le `claude` officiel qui tourne sur le PC, avec la connexion de l'utilisateur, et l'app ne lit ni ne transmet ses identifiants.

## Options écartées

- **Remote Control de Claude Code** : la fonction officielle couvre la lecture, les réponses, les permissions et les notifications, sans rien à héberger. Mais on n'y retrouve pas l'organisation de Claude Manager, seules les conversations dont le terminal tourne sont joignables, et démarrer une conversation demande un processus par dossier.
- **Tunnel Cloudflare** : rien à installer sur le téléphone, mais l'adresse est publique et une adresse stable demande un domaine.
- **WireGuard seul** : port, clés et certificat HTTPS à gérer par chaque utilisateur.
- **Notre propre relais** : un serveur à héberger et à sécuriser pour tous les utilisateurs.
- **Rendre la fenêtre actuelle utilisable sur petit écran** : elle est conçue pour 820 px au moins, avec des onglets et une barre latérale.
- **Déplacer tout de suite la logique dans le cœur Rust** : permettrait de fermer la fenêtre, mais demande un émulateur de terminal en Rust et la réécriture des parties les plus délicates de l'app, sans rien de visible avant la fin.

## Conséquences

- La fenêtre de Claude Manager doit rester ouverte, éventuellement réduite. Un navigateur peut ralentir les minuteurs d'une page cachée : l'essai technique (ticket 01) le vérifie avant tout le reste. En cas d'échec, la lecture des permissions passe d'abord dans le cœur Rust.
- L'état des cartes vit dans l'onglet de la conversation : agir depuis le téléphone sur une conversation sans onglet l'ouvre en arrière-plan sur le PC.
- Un téléphone appairé peut autoriser des commandes sur le PC. Le serveur n'expose qu'une liste fermée d'actions, jamais l'ensemble des commandes Tauri, et ne reçoit que des identifiants, jamais de chemins.
- Les cookies ne sont pas séparés par port : un autre outil publié par Tailscale sur le même PC pourrait recevoir le jeton du téléphone. L'app refuse de partager son adresse et prévient pour les autres ports. Une clé propre au téléphone, signant chaque requête, réglerait le problème ; écartée pour la première version.
- Un téléphone volé et déverrouillé garde l'accès jusqu'à sa révocation au PC ou son retrait depuis la console Tailscale : choix assumé, plutôt qu'un code à chaque ouverture.
- Les notifications passent par le service du navigateur (Google, Apple) : leur contenu est chiffré et se limite au nom de la conversation et à son état.

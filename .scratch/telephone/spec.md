# Accès depuis le téléphone

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Téléphone*, *Téléphone appairé*, *État*, *Carte de permission*, *Futur prompt*, *File*). Décisions : [ADR 0014](../../docs/adr/0014-acces-depuis-le-telephone.md) (webapp, Tailscale, rôle de la fenêtre), [ADR 0008](../../docs/adr/0008-permissions-en-cartes-dans-la-conversation.md) (seul l'utilisateur répond), [ADR 0001](../../docs/adr/0001-terminal-integre-plutot-que-agent-sdk.md).

## Objectif

Loin du PC, on ne sait pas si une conversation attend une réponse, et on ne peut ni la débloquer ni lancer la suite. On veut retrouver Claude Manager sur son téléphone, en Wi-Fi comme en 4G, tant que le PC est allumé.

## Principes

- **Module** *Téléphone* (anglais : *Phone*), désactivé par défaut. Désactivé, aucun serveur ne tourne.
- **Android et iPhone**, par une webapp installable. Premier appareil de test : Android.
- **Le PC reste la référence** : Claude Manager doit y être lancé, session Windows ouverte (même verrouillée), fenêtre ouverte ou réduite.
- **Rien d'actif sans geste** : un appui sur le téléphone vaut un clic au PC.

## Périmètre

| Sur le téléphone | Sur le PC seulement |
|---|---|
| Projets, catégories et sections (consultation) | Réorganisation : déplacer, créer des sections, couleurs |
| Conversations et leur état, recherche | Hubs |
| Conversation complète, pièces jointes, photos | Review et fenêtre de diff |
| Répondre, interrompre, permissions, questions | Réglages et compte |
| Nouvelle conversation, futurs prompts | |
| Hand off, archivage, limites d'utilisation | |
| Chantier et sa file | Suggestions 💡, propositions de skills, bandeau des vérifications |

- La différence de code d'une **carte de permission** reste visible : il faut la voir pour décider.
- Les conversations membres d'un hub ou en review se lisent comme les autres. `/pair-review` tapé sur le téléphone est refusé, avec un message qui renvoie au PC.
- Hors périmètre : allumer le PC à distance, tourner sans session Windows ou fenêtre fermée, utiliser l'app hors ligne.

## Architecture

- **Serveur** dans le cœur Rust, sur `127.0.0.1` seulement. Il sert la webapp (donc toujours de la même version que l'app), les données et les changements en direct.
- **Webapp** séparée de l'interface du PC, dans le même dépôt. Navigation : projets → conversations → conversation.
- **Deux chemins** : ce que le cœur sait faire (scan, lecture d'une conversation, recherche) est servi directement ; ce qui dépend de la fenêtre lui est transmis, et sa réponse revient au téléphone. Fenêtre absente ou muette : erreur claire, jamais d'attente sans fin.
- Agir sur une conversation sans onglet, ou en veille, ouvre ou réveille son onglet **en arrière-plan** sur le PC, sans changer l'onglet affiché. La lire ne lance rien.

## Sécurité

Une session de webapp volée permet d'exécuter des commandes sur le PC. On se protège d'un autre appareil du réseau Tailscale, d'un site ouvert dans un navigateur, d'un contenu piégé affiché dans une conversation, d'un autre service web du même PC et d'un téléphone volé. Un programme malveillant déjà lancé sous le compte de l'utilisateur est hors modèle : il a déjà tout.

### Appairage

- Le PC affiche un QR code à usage unique, valable 5 minutes au plus. L'appairage n'est actif qu'**après un clic au PC**, qui montre l'appareil et son compte Tailscale.
- Le téléphone reçoit un jeton propre ; le PC n'en garde qu'une empreinte. Le jeton est **lié au compte Tailscale** relevé à l'appairage : compte différent ou absent, refus. C'est une protection en plus du jeton, jamais à sa place.
- **iPhone** : la webapp est installée d'abord, puis appairée depuis la webapp installée. Jamais de jeton durable dans une adresse ni dans le manifeste.
- Un appairage dure jusqu'à sa **révocation** depuis le PC, ou **30 jours sans utilisation**. La révocation coupe aussitôt les connexions ouvertes. Pas de code à chaque ouverture : on s'appuie sur le verrouillage du téléphone.
- **Téléphone volé** : loin du PC, on le retire depuis la console Tailscale. Les réglages et l'écran d'appairage l'expliquent.

### Serveur et webapp

- Toute requête exige un téléphone appairé, sauf l'appairage et les fichiers statiques de la webapp, qui ne contiennent aucune donnée. Hôte et origine sont vérifiés.
- **Liste fermée d'actions** : les commandes Tauri ne sont pas exposées en bloc. Le téléphone n'envoie que des **identifiants** (projet, conversation, demande, pièce jointe) ; le PC en déduit les chemins.
- **Contenu piégé** : politique de sécurité de contenu stricte, aucun script en ligne, et aucune pièce jointe servie comme une page.

## Tailscale

- L'app **détecte** Tailscale, guide pas à pas (installer, se connecter, activer HTTPS), puis active le lien **après un clic**. Elle ne l'installe pas et ne touche pas au compte.
- Avant d'activer, elle prévient que le certificat HTTPS rend publics le nom du PC et celui du réseau Tailscale (pas l'accès). Désactiver le module retire le lien, sans toucher aux autres liens de l'utilisateur.
- **Le lien ne survit pas à l'app**, même après un plantage, et n'est jamais public (Funnel).
- **La webapp occupe seule son adresse** (nom et port) : si un autre outil y est déjà publié, l'activation est refusée. S'il y en a sur d'autres ports de ce PC, l'app prévient qu'ils pourraient recevoir l'accès du téléphone.

## Répondre et débloquer

- **Cartes de permission et de questions** : mêmes options et mêmes libellés qu'au PC, « ne plus demander » compris.
- **PC et téléphone restent actifs en même temps.** La première réponse l'emporte : la réponse du téléphone désigne la demande précise à laquelle elle répond, l'écran est relu juste avant de taper, et rien n'est tapé si ce n'est plus elle.
- **Contenu et boîte qui ne concordent pas** : aucune option n'est proposée, le téléphone renvoie à l'écran du terminal.
- **Aucun message** ne part du téléphone tant qu'une permission ou une question attend, que la boîte soit reconnue ou non.
- Brouillons non synchronisés. Le téléphone ne change jamais la taille du terminal.
- **Boîte non reconnue** : le téléphone montre l'écran du terminal, avec les flèches, Entrée, Échap et une saisie de texte.

## Notifications

- Reçues **webapp fermée comprise**, quand une conversation passe *à toi* ou *action requise*, avec les mêmes exclusions que les notifications système (tours tapés par l'app).
- Seulement si l'utilisateur **n'est pas au PC** (session verrouillée, ou 2 minutes sans clavier ni souris), et jamais pour la conversation affichée sur ce téléphone.
- Contenu : nom de la conversation et état, jamais de code ni de commande. Un appui ouvre la conversation.
- Un interrupteur sur chaque téléphone les coupe.

## Veille du PC

Module actif et PC **sur secteur** : l'app empêche la mise en veille, l'écran peut s'éteindre. Réglage du module, activé par défaut.

## Étapes

1. **Essai technique** : ticket 01. S'il échoue sur la fenêtre réduite, la lecture des permissions passe d'abord dans le cœur Rust.
2. **Suivre** : 02 à 06.
3. **Débloquer** : 07 à 11. Première release possible.
4. **Lancer** : 12 et 13.
5. **Chantier** : 14.

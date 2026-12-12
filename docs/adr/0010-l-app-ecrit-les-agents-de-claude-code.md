# L'app écrit les fichiers d'agents de Claude Code, seulement depuis l'éditeur des reviewers

Les reviewers spécialisés sont des agents de Claude Code (`.claude/agents/<nom>.md` du projet ou `~/.claude/agents/<nom>.md`), lancés par `claude --agent <nom>`. On veut les créer et les modifier depuis Claude Manager. Jusqu'ici l'app lisait les dossiers de Claude Code sans jamais y écrire (commandes, skills, `.scratch` du Chantier).

On décide que **l'app écrit un fichier d'agent, mais seulement sur une action explicite dans l'éditeur des reviewers** (Enregistrer, Supprimer), à ces conditions :

- **Rien n'est perdu.** Ce que l'éditeur ne connaît pas (autres clés d'en-tête, commentaires) est conservé tel quel, et les fins de ligne du fichier sont gardées.
- **Pas d'écrasement silencieux.** Si le fichier a changé sur le disque depuis qu'on l'a ouvert, l'enregistrement est refusé.
- **Gestion de versions respectée.** En p4, l'app ouvre le fichier (`p4 edit`, `p4 add`, `p4 delete`) dans la changelist par défaut, jamais dans une changelist de conversation. En git, elle écrit seulement : l'utilisateur commit.
- **Nulle part ailleurs.** Cette permission vaut pour `.claude/agents/` et rien d'autre : l'app n'écrit toujours ni dans les skills, ni dans les commandes, ni dans `.scratch`.

Et on garde, côté lancement, que **la lecture seule du reviewer est imposée par l'app** (`--tools=Read,Grep,Glob`, `--strict-mcp-config`), pas par le fichier d'agent : vérifié sur Claude Code 2.1.346, `--tools` restreint les outils déclarés par l'agent.

## Options écartées

- **Des profils de reviewer dans la configuration de l'app** : plus simple et entièrement contrôlé par l'app, mais ni partageables avec l'équipe, ni versionnés avec le projet, ni utilisables hors de Claude Manager (terminal, Claude Desktop, sous-agent d'une autre conversation).
- **Lire les agents sans les éditer** (on les écrit à la main ou avec `/agents`) : fidèle au principe de lecture seule, mais il faut quitter l'app pour la partie qui compte le plus, le prompt.

## Conséquences

- Un agent personnel modifié dans l'app vaut pour toutes les conversations de Claude Code, pas seulement pour les reviews.
- Un agent créé pour la review déclare `tools: Read, Grep, Glob`, mais quelqu'un peut le modifier : utilisé comme sous-agent hors de la review, il aura les outils qu'il déclare.
- Le prompt de l'agent remplace le prompt système de Claude Code : la qualité de la review dépend entièrement de ce texte. L'éditeur part donc du pitch de base.

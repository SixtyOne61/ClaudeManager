# Reviewers spécialisés

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Module*, *Review*, *Reviewer*, *Reviewer spécialisé*, *Auteur*). Décisions : [ADR 0001](../../docs/adr/0001-terminal-integre-plutot-que-agent-sdk.md) (Claude Code tel qu'Anthropic le fournit), [ADR 0004](../../docs/adr/0004-boucle-de-review-automatique.md) (boucle de review), [ADR 0010](../../docs/adr/0010-l-app-ecrit-les-agents-de-claude-code.md) (l'app écrit les fichiers d'agents). Prolonge [la spec de la Review](../review/spec.md).

## Objectif

Aujourd'hui le reviewer n'a qu'une consigne : le pitch de base du module, plus l'ajout du projet. On veut pouvoir choisir, à chaque review, un **reviewer spécialisé** (sécurité, performances, Unreal…), défini comme un **agent de Claude Code** : un fichier `.claude/agents/<nom>.md` du projet (versionné, partagé avec l'équipe) ou `~/.claude/agents/<nom>.md` (personnel). On le choisit par `/pair-review <nom>`, avec la liste des noms possibles affichée pendant la frappe, et on crée ou modifie ces agents depuis l'onglet Review des réglages.

## Ce que Claude Code fait (vérifié sur 2.1.346)

- `claude --agent <nom>` lance toute la session **en tant que** cet agent : son prompt **remplace** le prompt système de Claude Code (il n'en reste presque rien), son `model` et ses `tools` s'appliquent.
- `--tools=…` passé en plus **restreint** les outils à ceux présents dans les deux listes : un agent qui déclare `Edit, Bash` lancé avec `--tools=Read,Grep,Glob` n'a que les outils communs. Une écriture forcée (même en `bypassPermissions`) n'a rien créé.
- `--model` passé en plus **remplace** le `model` de l'agent.
- Même nom dans le projet et dans `~/.claude/agents/` : **celui du projet gagne**.
- Nom inconnu : Claude Code refuse de démarrer (`--agent 'x' not found. Available agents: …`).
- L'agent est enregistré dans le `.jsonl` (`"agentSetting":"<nom>"`) : une reprise **sans** `--agent` retrouve ses outils et sa consigne.
- Le CLAUDE.md du projet **est chargé** avec `--agent`, comme sans agent (vérifié dans ce dépôt, ticket 02). Dans un dossier jetable non approuvé, il ne l'est ni avec ni sans agent. Le premier message n'a donc pas à le rappeler.

## Principes

- Partie du **module Review** : rien n'apparaît s'il est désactivé.
- **Sans nom, rien ne change** : `/pair-review` seul garde le pitch de base actuel, sans `--agent`.
- **La lecture seule reste garantie par l'app** : `--tools=Read,Grep,Glob` et `--strict-mcp-config` sont toujours passés, quoi que déclare l'agent.
- **Le contrat de réponse reste dans le message de l'app** (`CONTRACT` de `review/exchange.rs`), jamais dans le fichier d'agent : la boucle doit pouvoir lire le verdict quel que soit l'agent.
- **L'app n'écrit un fichier d'agent que sur une action explicite** dans l'éditeur (Enregistrer, Supprimer) : ADR 0010.

## Quels agents sont des reviewers possibles

- Les fichiers `*.md` de `~/.claude/agents/` (`$CLAUDE_CONFIG_DIR/agents` s'il est défini) et de `.claude/agents/` du projet, cherchés comme les commandes du projet : du dossier de la conversation jusqu'à la racine du dépôt (`commands_list::project_dirs`).
- Le nom est celui de l'en-tête (`name:`), à défaut le nom du fichier. La description vient de `description:`.
- Pas les agents intégrés de Claude Code (`general-purpose`, `Explore`, `Plan`…) ni ceux des plugins : ce ne sont pas des reviewers.
- Un agent du projet qui porte le nom d'un agent personnel **masque** ce dernier (comme dans Claude Code) ; l'agent personnel est listé avec la mention « masqué par l'agent du projet » dans l'éditeur, et n'apparaît pas dans le menu.
- Fichier illisible ou en-tête invalide : listé dans l'éditeur avec l'erreur, absent du menu.

## Choisir le reviewer : `/pair-review <nom>`

- L'entrée `/pair-review` du menu `/` affiche l'indication d'argument `[reviewer]`.
- Après `/pair-review ` (avec l'espace), un **second menu**, de la même forme que le menu `/` et le menu `@`, liste les choix :
  - en tête, **« Par défaut »** : le pitch de base du module (Entrée sur `/pair-review` seul fait la même chose) ;
  - puis chaque reviewer spécialisé : nom, description, badge *projet* ou *personnel*, et son modèle s'il en déclare un ;
  - filtré pendant la frappe avec la même recherche que le menu `/` ; ↑ ↓ naviguer, Tab ou Entrée compléter, Échap fermer ;
  - dernière ligne : « Gérer les reviewers… », qui ouvre l'onglet Review des réglages.
- Aucun reviewer spécialisé : le second menu montre « Par défaut » et « Créer un reviewer… ».
- Nom inconnu à l'envoi : la review n'est pas lancée, un message d'erreur sous la zone de saisie donne les noms possibles. Le texte reste dans la zone de saisie.
- Le nom est comparé tel quel (les noms d'agents sont en minuscules et tirets).

## Lancement

- Arguments du reviewer (`reviewer_args`) : en plus de l'existant, `--agent <nom>`.
- **Modèle** : celui de l'agent s'il en déclare un (on ne passe alors pas `--model`), sinon les réglages actuels (projet, puis module, puis `opus`).
- **Premier message** : avec un agent, le pitch de base n'est **pas** envoyé (la consigne est dans le prompt système de l'agent). L'**ajout au pitch du projet** est envoyé, sous « Propre à ce projet : ». Le reste ne change pas : dépôt, lecture seule, demande, vérification, diff, contrat.
- La review retient le nom de l'agent (`Review.agent`), pour l'afficher (bandeau, titre de la conversation du reviewer : « Review (sécurité) ») et pour le coût.
- La reprise du reviewer (retour de veille, redémarrage) n'a rien de spécial à faire : Claude Code retrouve l'agent dans le `.jsonl`. On repasse quand même `--agent` si l'app relance avec les mêmes arguments.

## Éditeur dans l'onglet Review

Une section **« Reviewers spécialisés »**, sous le pitch de base :

- **Liste** : les agents personnels, puis ceux du projet choisi dans l'onglet (sélecteur de projet existant). Pour chacun : nom, description, emplacement, modèle, et selon le cas « masqué par l'agent du projet » ou l'erreur de lecture.
- **Créer** : emplacement (*ce projet* ou *personnel*), puis les champs ci-dessous. Le prompt est **pré-rempli avec le pitch de base** (celui des réglages, sinon le défaut), parce que le prompt de l'agent remplace celui de Claude Code et fait toute la qualité de la review.
- **Champs** :
  - **Nom** : minuscules, chiffres et tirets ; unique dans son emplacement. Il sert à `/pair-review <nom>` et donne le nom du fichier `<nom>.md`.
  - **Description** : obligatoire (Claude Code l'exige) ; affichée dans le menu.
  - **Modèle** : « Hérité des réglages Review » (aucune ligne `model:`), `opus`, `sonnet`, `haiku`, ou un nom libre.
  - **Prompt** : zone de texte, le corps du fichier.
  - **Outils** : pas modifiable ici. Un agent créé par l'app déclare `tools: Read, Grep, Glob`. Texte d'aide : « Pour une review, seuls Read, Grep et Glob sont donnés, quoi qu'il soit écrit dans l'agent. »
- **Modifier** : mêmes champs. Tout ce que l'éditeur ne connaît pas (autres clés d'en-tête comme `color`, `skills`, commentaires) est **conservé tel quel**. Renommer renomme le fichier.
- **Supprimer** : avec confirmation qui donne le chemin du fichier.
- **Ouvrir le fichier** : dans l'éditeur de texte du système, pour aller au-delà des champs.
- **Conflit** : si le fichier a changé sur le disque depuis son ouverture dans l'éditeur, Enregistrer est refusé (« Le fichier a été modifié ailleurs : recharger ? »).
- **Perforce** : dans un projet p4, les fichiers sont en lecture seule tant qu'ils ne sont pas ouverts. L'app fait `p4 edit` (fichier existant), `p4 add` (nouveau) ou `p4 delete` dans la **changelist par défaut**, jamais dans une changelist de conversation, et l'indique après l'enregistrement. En git : le fichier est simplement écrit, l'utilisateur le commit.
- Fichiers écrits en UTF-8 sans BOM, fins de ligne du fichier existant (LF pour un nouveau).

## Hors périmètre

- Un reviewer par défaut réglable par projet (on choisit seulement par `/pair-review <nom>`).
- Plusieurs reviewers en même temps sur une même review.
- Les agents de plugins et les agents intégrés de Claude Code comme reviewers.
- Un éditeur d'agents en dehors de la Review (agents de travail, sous-agents).

## Tickets

| # | Ticket | Bloqué par |
|---|---|---|
| 01 | Lister les reviewers spécialisés (Rust, testé) | none |
| 02 | Lancer `/pair-review <nom>` avec l'agent | 01 |
| 03 | Menu des reviewers après `/pair-review ` | 01 |
| 04 | Lire et écrire un fichier d'agent sans rien perdre (Rust, testé) | 01 |
| 05 | Éditeur des reviewers dans l'onglet Review | 04 |

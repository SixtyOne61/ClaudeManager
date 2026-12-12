# Lancer `/pair-review <nom>` avec l'agent

Status: done
Blocked by: 01

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- `TerminalView` reconnaît `/pair-review` suivi d'un nom (aujourd'hui `/^\/pair-review\s*$/`) et passe le nom à `onReview`. `/pair-review` seul : comportement actuel.
- Nom inconnu (absent de `list_reviewer_agents`, ou masqué, ou en erreur) : pas de review, message d'erreur sous la zone de saisie avec les noms possibles, texte gardé.
- `Review` retient `agent: Option<String>` (rétrocompatible avec les reviews déjà enregistrées).
- `reviewer_args` :
  - ajoute `--agent <nom>` ;
  - garde **toujours** `--tools=Read,Grep,Glob` et `--strict-mcp-config` ;
  - ne passe pas `--model` si l'agent déclare un modèle ; sinon `model_for` comme aujourd'hui.
- Premier message (`reviewer_first`) : avec un agent, pas de pitch de base ; l'ajout au pitch du projet est gardé, sous « Propre à ce projet : ». Le reste (dépôt, lecture seule, contexte, diff, contrat) ne change pas.
- Nom de l'agent affiché dans le bandeau de review et dans le titre de la conversation du reviewer.
- **À vérifier dans l'app, sur un vrai projet** : le CLAUDE.md du projet est-il chargé quand le reviewer tourne avec `--agent` ? (Par exemple : une consigne repérable dans CLAUDE.md et une question au reviewer.) S'il ne l'est pas, ajouter au premier message, avec un agent seulement : « Lis d'abord les CLAUDE.md du dépôt pour ses conventions. » Noter le résultat dans les commentaires de ce ticket et dans la spec.

## Vérifications

- Tests Rust : `reviewer_args` avec agent avec et sans modèle, sans agent (inchangé) ; `reviewer_first` avec agent (pas de pitch de base, ajout du projet présent, contrat présent) et sans agent (inchangé) ; désérialisation d'une `Review` sans `agent`.
- Test Vitest : reconnaissance de `/pair-review`, `/pair-review securite`, `/pair-review  securite  `.
- À la main : une review lancée avec un agent de test, conversation du reviewer avec `"agentSetting"` dans son `.jsonl` et seulement Read, Grep et Glob.

## Comments

**CLAUDE.md avec `--agent` (Claude Code 2.1.346, 2026-12-12) : chargé.** Dans ce dépôt, avec un agent de test du projet (`model: haiku`) lancé par `claude -p --agent <nom> --tools= --strict-mcp-config` (aucun outil : impossible de lire le fichier), la question « où vivent les issues, quels labels de triage ? » a obtenu la réponse exacte du CLAUDE.md, comme sans agent. Dans un dossier jetable (`git init` + CLAUDE.md), il n'était chargé ni avec ni sans agent : dossier non approuvé, pas un effet de `--agent`. La phrase « Lis d'abord les CLAUDE.md… » n'est donc **pas** ajoutée au premier message.

Fait :
- `parsePairReview` (`src/modules/review/command.ts`) : `/pair-review` seul ou suivi d'un nom ; testé en Vitest.
- Nom inconnu : `review_start` le refuse (`review.unknownAgent`, avec les noms possibles, ou `review.unknownAgentNone`) ; l'erreur remonte en `InputError` et s'affiche sous la zone de saisie, texte gardé. Une seule vérification, côté Rust (`agents::discover`, agents utilisables seulement).
- `Review.agent`, `reviewer_args(settings, review, agent_model)`, `ReviewSettings::reviewer_pitch` ; `launch_args` relit l'agent pour savoir s'il déclare un modèle.
- Titre : la conversation du reviewer est créée avec `--name "Review (<nom>)"` ; bandeau : « Reviewer <nom> » chez l'auteur et chez le reviewer.

Reste à faire à la main dans l'app : une review avec un agent de test, et vérifier `"agentSetting"` dans le `.jsonl` du reviewer et ses seuls outils Read, Grep, Glob (non fait ici : l'app n'a pas été lancée).

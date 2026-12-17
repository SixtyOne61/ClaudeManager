# Chantier

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Module*, *Chantier*, *Ticket*, *Section*, *Futur prompt*, *Hand off*, *État*). Décision : [ADR 0002](../../docs/adr/0002-observer-la-messagerie-de-claude-code.md) (l'app affiche et ne tape dans un terminal qu'après un clic).

## Objectif

Quand on mène une feature ou une phase avec Claude, le travail est découpé en tickets sous `.scratch/` (convention des skills : `spec.md` + `issues/NN-<slug>.md` avec une ligne `Status:`). On veut voir l'avancement de ce découpage dans Claude Manager et lancer un ticket en un clic.

## Principes

- **Module** `chantier` (anglais : *Board*), **désactivé par défaut**, isolé comme Review et Skills (`src/modules/chantier/`, réglages dans `Config::modules.chantier`).
- **L'app n'écrit jamais dans `.scratch`.** C'est Claude qui change `Status:` (sur consigne du prompt de lancement). L'app lit, surveille et rafraîchit.
- **Convention d'en-tête** (ADR 0011) : tant que le projet n'a pas le bloc de convention de Claude Manager (dans `docs/agents/issue-tracker.md`, sinon `CLAUDE.md`), la vue propose « Installer » ; elle signale aussi les tickets au statut illisible.
- **Détection automatique** : un projet a un chantier s'il contient un dossier `.scratch/` avec au moins un sous-dossier. Rien à configurer.
- On ne lit **que** `.scratch/*/`. Pas de `ROADMAP.md`, pas de `docs/spikes/` (texte libre propre à un projet).

## Lecture de `.scratch`

- Chaque sous-dossier de `.scratch/` est un **lot** :
  - nom en `phase-*` → affiché comme phase : `phase-3a-local-chat` → « Phase 3a — Local chat » (titre de `spec.md` s'il existe, sinon nom du dossier mis en forme) ;
  - sinon → feature, titre = premier titre `# ` de `spec.md`, à défaut le nom du dossier.
- Tickets = `issues/NN-*.md` (numéro `NN` en tête du nom). Titre = premier `# ` du fichier, sans le numéro répété.
- Lignes lues en tête de ticket (avant le premier `## `) :
  - `Status: <valeur>` ;
  - `Blocked by: …` : on ne garde que les **numéros** (`08 (done)` → 08 ; `none` et texte libre → aucun) ; `all` = tous les autres tickets du lot.
- Un dossier sans `spec.md` ni ticket (notes, audit…) n'est pas un lot : il n'apparaît pas parmi les lots, mais en bas de la vue dans « À nettoyer » (nom, nombre de fichiers), avec un bouton **Mettre à la Corbeille** (confirmation listant ses fichiers). C'est la seule écriture de l'app dans `.scratch/`, et elle reste récupérable.
- Un lot sans ticket (spec globale découpée dans d'autres lots, ou spec pas encore découpée) s'affiche comme une **spec seule** : une ligne simple, en bas de la liste, qui ouvre la spec ; ni barre de progression ni compté dans le résumé.

### Statuts

| Groupe | Valeurs |
|---|---|
| **À faire** | `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, pas de ligne `Status:`, **valeur inconnue** (affichée brute en petit) |
| **En cours** | `claimed`, ou une conversation liée dont l'état est *en cours* ou *action requise* |
| **Fait** | `resolved`, `done` |
| — | `wontfix` : barré, affiché avec les faits, **hors** du calcul de progression |

Comparaison sans tenir compte de la casse.

Un ticket est **bloqué** si un des tickets qu'il cite n'est pas *Fait* (ni `wontfix`). Un numéro qui ne correspond à aucun ticket est ignoré.

## Vue Chantier

- Ouverte dans un **onglet** (comme la vue Hub), une par projet.
- Points d'entrée : une **icône** sur le projet dans la barre latérale (seulement si le module est actif et le projet a un chantier, **sans compteur**), un bouton « Chantier » dans l'en-tête du projet (à côté de « Préparer un prompt »), la palette de commandes (« Chantier : <projet> »).
- Retour : un lien « ← <projet> » en haut de la vue ramène à la vue du projet.
- En-tête : résumé global (« 3 lots · 12/20 tickets faits ») et bouton « Tout déplier / Tout replier » (agit sur les lots).
- Liste des lots avec une **barre de progression** (« 14/15 faits », `wontfix` exclus du total). Ordre : lots avec un ticket en cours, puis lots non terminés, puis lots terminés **repliés en bas**. À l'intérieur d'un groupe, ordre alphabétique du dossier.
- Ligne d'un lot : titre, compteurs « N en cours » / « N à faire », barre de progression, icône qui ouvre la spec.
- Déplier un lot : ses tickets en trois groupes **En cours / À faire / Fait**, triés par numéro. Chaque groupe se replie d'un clic sur son titre ; « Fait » est replié par défaut sauf dans un lot terminé.
- Un ticket affiche : icône d'état, numéro, titre, statut brut si inconnu, badge « Bloqué par 02, 03 » s'il est bloqué, pastille d'état de sa dernière conversation liée, bouton **Lancer ▾** (sur un ticket fait ou `wontfix`, visible seulement au survol). Cliquer le titre ouvre le fichier du ticket.
- Pas de kanban ni de glisser-déposer (l'app n'écrit pas les statuts).

## Lancer un ticket

- **Lancer** : nouvelle conversation dans le projet, réglages par défaut du projet (même chemin que « Nouvelle conversation », comme les futurs prompts), premier message tiré d'un **modèle** modifiable dans les réglages du module. Variables : `{ticket}` (chemin relatif du ticket), `{spec}` (chemin relatif de la spec), `{title}`, `{lot}`. Modèle par défaut :
  > Traite le ticket `{ticket}` (spec : `{spec}`). Passe sa ligne `Status:` à `claimed` en commençant et à `done` quand il est fini (cette ligne ne contient que la valeur).
- Ticket **bloqué** : confirmation avant de lancer (« Ce ticket est bloqué par 02, 03. Lancer quand même ? »).
- Menu **▾** : « Lancer dans un worktree », « Mettre en futur prompt » (ajoute le texte aux futurs prompts du projet ; le lien ticket ↔ conversation est créé quand ce futur prompt est lancé).
- La conversation prend le **nom du ticket** (« 04 Advisor… »).
- **Rangement** : dans la section du lot.
  - L'app retient l'**identifiant** de la section associée à un lot (`.scratch/<dossier>`), jamais son nom : renommée ou déplacée dans une sous-section, elle reste la cible.
  - Premier lancement d'un lot : si une section du même nom que le lot existe déjà (à n'importe quelle profondeur), elle est réutilisée ; sinon elle est créée à la racine du projet.
  - Elle n'est recréée que si elle a été supprimée.

## Lien ticket ↔ conversation

- Stocké par l'app dans `config.json` (préférences du projet, module `chantier`) : par ticket (chemin relatif), la liste ordonnée des conversations lancées.
- Le ticket affiche la pastille d'état de la **dernière** conversation ; clic → ouvre la conversation. Un petit menu liste les précédentes.
- Tant que cette conversation est *en cours* ou *action requise*, le ticket est affiché **En cours**, même si le fichier n'a pas encore changé.
- **Hand off** : la suite remplace la parente dans le lien.
- Le lien reste visible une fois le ticket *Fait*.
- Conversation supprimée ou passée à la corbeille → retirée du lien.

## Mise à jour

- L'app surveille `.scratch/` des projets dont la vue Chantier est ouverte (crate `notify`, déjà utilisée), avec un anti-rebond court, et rafraîchit la vue.
- Lecture à l'ouverture de la vue ; aucune lecture quand le module est désactivé.

## Tickets

| # | Ticket | Bloqué par |
|---|---|---|
| 01 | Module Chantier et lecture de `.scratch` (backend + tests) | none |
| 02 | Vue Chantier et points d'entrée | 01 |
| 03 | Surveillance de `.scratch` et rafraîchissement | 02 |
| 04 | Lancer un ticket (modèle, nom, section, worktree, futur prompt) | 02 |
| 05 | Lien ticket ↔ conversation (pastille, en cours, hand off) | 04 |

## Hors périmètre (pour plus tard)

- Lire `ROADMAP.md` et `docs/spikes/` (ou un `Type: spike` dans les tickets).
- Changer un statut depuis l'app.
- Compteur dans la barre latérale.

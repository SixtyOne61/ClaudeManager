# Futurs prompts

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Projet*, *Conversation*, *État*, *Futur prompt*, *À lancer*). Décisions : [ADR 0002](../../docs/adr/0002-observer-la-messagerie-de-claude-code.md) (l'app ne tape dans un terminal qu'après un clic).

## Objectif

Quand plusieurs conversations travaillent déjà dans un projet, on veut parfois attendre qu'elles aient fini avant de lancer une nouvelle tâche. Pour ne pas l'oublier, on la note comme **futur prompt** dans le projet, et on la lance à la main quand on le décide.

## Principes

- Un futur prompt appartient à **un seul projet** et n'existe que dans ce projet.
- **Lancement uniquement manuel** : aucun déclenchement automatique (fin des conversations, minuterie…). Conforme à l'ADR 0002, pas de nouvel ADR.
- **Fonctionnalité de base**, toujours disponible (pas un module).
- **Texte seul** : ni modèle, ni mode, ni pièces jointes, ni worktree mémorisés. Les mentions `@"chemin"` tapées dans le texte passent telles quelles.

## Données

- Stockage dans `config.json`, champ `pending_prompts` de `ProjectPrefs` (`#[serde(default)]`, liste vide par défaut, pas de migration ni de changement de `CONFIG_VERSION`).
- Un élément : `{ id, text }`. L'ordre de la liste est l'ordre affiché.
- Le titre affiché est la **première ligne** du texte (pas de champ titre).
- Les prompts survivent au redémarrage de l'app.
- **Suppression avec le projet** : quand un projet disparaît de Claude Code (son dossier sous `~/.claude/projects` n'existe plus, il sort de la liste de l'app), ses futurs prompts sont supprimés. Quand seul le dossier sur le disque est introuvable (`exists = false`, peut-être temporaire), on les garde mais « Lancer » est désactivé.

## Interface

### Bloc « À lancer » (vue projet)

- Bloc repliable **en haut de la vue projet**, au-dessus des sections de conversations. Masqué quand la liste est vide (hors saisie en cours).
- Chaque élément : la première ligne du texte, un bouton **Lancer**, une icône **poubelle**.
- **Ajouter** : bouton **« Préparer un prompt »** (icône carnet avec stylo) dans l'en-tête du projet, à la place de l'ancien « Nouveau dans un terminal externe », ou « + » du bloc ; zone de texte multi-lignes ; **Ctrl+Entrée** valide, **Échap** annule. Le nouvel élément va en bas.
- **Modifier** : clic sur le texte → édition sur place (mêmes raccourcis).
- **Supprimer** : poubelle, sans confirmation.
- **Réordonner** : glisser-déposer.

### Compteur (barre latérale)

- À côté du nom du projet, un compteur du nombre de futurs prompts (absent à zéro).

### Ajout depuis une conversation

- Un bouton « Préparer un prompt » dans le pied d'une conversation (`ConversationFooter`) ouvre une petite fenêtre de saisie (mêmes raccourcis). Le prompt est rangé dans le projet de cette conversation.
- Pas de raccourci clavier global en v1.

## Lancement

1. Clic sur **Lancer** : on suit le même parcours que « Nouvelle conversation » (`newConversation` / `startNewConversation` dans `App.tsx`), y compris la proposition de worktree si elle est active ; la conversation est créée à la racine du projet (hors section).
2. L'élément passe à l'état **en cours de lancement** (non cliquable).
3. Le texte est envoyé avec `sendWhenReady` (`src/handoff.ts`) une fois Claude prêt.
4. **Succès** : le prompt est retiré de la liste. Pas d'« annuler ».
5. **Échec** (délai de 90 s dépassé, terminal fermé, fenêtre de worktree annulée) : le prompt reste dans la liste avec un message d'erreur, et peut être relancé.

## Textes

- Nouvelle zone i18n `src/i18n/fr/pendingPrompts.ts` (clés `pendingPrompts.*`), ajoutée dans `src/i18n/fr.ts`.

## Hors périmètre (v1)

- Envoi d'un futur prompt dans une conversation existante.
- Lancement automatique quand les conversations ont fini.
- Options par prompt (modèle, mode, section cible, worktree).
- Historique des prompts lancés.

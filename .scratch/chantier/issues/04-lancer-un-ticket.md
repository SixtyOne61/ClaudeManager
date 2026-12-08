# Lancer un ticket

Status: done
Blocked by: 02

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Réglage du module : modèle du premier message, variables `{ticket}`, `{spec}`, `{title}`, `{lot}`, modèle par défaut de la spec, bouton pour revenir au défaut.
- **Lancer** : même chemin que « Nouvelle conversation » / lancement d'un futur prompt (`newConversation`, `sendWhenReady`), ne pas le dupliquer. La conversation prend le nom du ticket.
- Ticket bloqué : confirmation avant de lancer.
- Menu ▾ : « Lancer dans un worktree », « Mettre en futur prompt ».
- Rangement dans la section du lot : identifiant de section retenu par lot dans `config.json` ; au premier lancement, réutiliser une section du même nom à n'importe quelle profondeur, sinon la créer à la racine ; recréer seulement si elle a été supprimée. Renommer ou déplacer la section ne change pas la cible.
- Pendant le lancement, le bouton est désactivé ; en cas d'échec, message court et on peut relancer.

## Vérifications

- Tests (Rust ou Vitest selon où vit la logique) du choix de section : première fois sans section, section existante en sous-section, section renommée, section déplacée, section supprimée.
- Test du remplissage du modèle.
- À la main : lancer un ticket, lancer dans un worktree, mettre en futur prompt, lancer un ticket bloqué.

## Comments

- Fait. Un ticket lancé devient un futur prompt hors liste (`ticketPrompt` dans `src/modules/chantier/launch.ts`) et passe par `launchPendingPrompt` → `newConversation` → `sendWhenReady`, comme un futur prompt de la liste (fenêtre « worktree » comprise). `PendingPrompt` gagne `name` (nom de la conversation) et `chantier` (`{ lot, lotTitle, ticket }`, utile au ticket 05) ; un futur prompt créé par « Mettre en futur prompt » garde donc le nom et la section au lancement. Nom : `claude --name "04 Titre"` au premier lancement (`name` de `pty_new_session`, testé : Claude Code écrit bien un `custom-title`). Section : `lotSection` (identifiant retenu dans `ProjectPrefs.chantier.sections[<dossier du lot>]`, sinon section du même nom que le lot à n'importe quelle profondeur, sinon nouvelle à la racine ; hors section par défaut). Modèle : onglet « Chantier » des réglages (`ChantierSettings.tsx`), modèle par défaut de la spec en constante non traduite (comme la consigne du hand off). Ticket bloqué : confirmation (sauf « Mettre en futur prompt », qui ne lance rien). Bouton désactivé pendant le lancement, erreur courte sur la ligne (état `promptRuns`, identifiant `chantier:<projet>:<ticket>`). Tests Vitest : `src/__tests__/chantierLaunch.test.ts`. Vérification à la main dans l'app pas encore faite.

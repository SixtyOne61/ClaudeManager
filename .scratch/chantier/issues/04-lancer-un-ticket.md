# Lancer un ticket

Status: ready-for-agent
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

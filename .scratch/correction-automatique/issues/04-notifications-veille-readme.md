# Notifications, veille et README

Status: ready-for-agent
Blocked by: 03

Spec : [../spec.md](../spec.md), « Principes »

## Ce qu'on veut

- **Une seule notification de fin de tour**, quand la main revient vraiment à l'utilisateur. Option active : la notification attend la fin des vérifications, puis celle de la boucle. Si rien n'est à vérifier, elle part sans retard notable.
- Son texte dit l'issue quand il y a eu correction : vérifications réussies, ou toujours en échec.
- *Action requise* reste signalée tout de suite, même pendant une correction.
- Option coupée : les notifications ne changent pas.
- **Veille** : un onglet n'est pas mis en veille pendant ses vérifications ni pendant une correction.
- **README** : la ligne « Vérifications de fin de tour » décrit l'option, et dit qu'elle est coupée par défaut.

## Pistes

- `src/notifications.ts` (décision pure) et `src/notify.ts` (`appDriven`). Le premier tour vient de l'utilisateur : `appDriven` ne suffit pas, il faut retarder l'envoi.
- `canSleep` dans `TerminalView.tsx`.

## Vérifications

- Tests TS : tour sans vérification, réussite immédiate, correction réussie, maximum atteint, permission pendant une correction, option coupée.
- `npm test`, `npm run build`, `npm run i18n:check`.
- À la main : app en arrière-plan, un échec corrigé ne donne qu'une notification.

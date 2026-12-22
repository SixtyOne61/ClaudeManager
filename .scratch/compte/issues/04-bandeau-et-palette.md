# Bandeau « Non connecté » et palette

Status: done
Blocked by: 01, 03

Spec : [../spec.md](../spec.md), « Principes ».

## Ce qu'on veut

- Barre latérale : bandeau « Non connecté · Se connecter » au-dessus des limites, seulement si `loggedIn` est faux.
- Palette : action « Se connecter » ou « Se déconnecter » selon l'état.

## Vérifications

- `npm run build`, `npm run i18n:check`.

## Comments

- Fait. `SignedOutBanner` au-dessus des limites (rien quand connecté ou état pas encore lu). Palette : `account.palette.login` / `logout` selon `currentAccount()`.

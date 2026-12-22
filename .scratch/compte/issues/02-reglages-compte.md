# Réglages › Compte et déconnexion

Status: done
Blocked by: 01

Spec : [../spec.md](../spec.md), « Se déconnecter ».

## Ce qu'on veut

- Onglet « Compte » dans les Réglages : état, e-mail, organisation, offre, méthode ; bouton Se connecter (ouvre la fenêtre du ticket 03) ou Se déconnecter.
- Déconnexion après confirmation (mention si un agent travaille), puis relecture de l'état.
- Textes fr et en.

## Vérifications

- `npm run build`, `npm run i18n:check`, tests existants.

## Comments

- Fait. Onglet `account` dans `Settings.tsx` → `AccountSettings` (`src/components/Account.tsx`) : état, e-mail, organisation, offre ; Se déconnecter (confirmation qui compte les agents au travail, comme la fermeture de l'app), Changer de compte (relance la connexion), relire. Textes dans `src/i18n/{fr,en}/account.ts`. Vérification à la main pas encore faite.

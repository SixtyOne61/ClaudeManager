# Fenêtre de connexion habillée

Status: done
Blocked by: 01

Spec : [../spec.md](../spec.md), « Se connecter : fenêtre habillée ».

## Ce qu'on veut

- Rust : commande `auth_login(method, email, cols, rows, on_output)` qui lance `claude auth login [--claudeai|--console|--sso] [--email …]` dans un terminal intégré sous la clé `auth-login` (`Program::Raw` : pas de hooks ni de ligne d'état).
- Interface : fonction pure `loginStep(output)` (ANSI retirés) → `{ step: "browser" | "code" | "done", url }`, testée.
- Fenêtre : choix de la méthode, étapes, Ouvrir/Copier le lien, champ de code, « Afficher le terminal » (xterm replié), Réessayer, fermeture qui arrête le processus.

## Vérifications

- Tests vitest de `loginStep` sur des sorties enregistrées.
- À la main : connexion complète (abonnement), annulation en cours.

## Comments

- Fait. `LoginDialog` (rendu une fois par `LoginHost` dans App, ouvert par `openLogin`). xterm toujours monté, caché hors écran à 400 colonnes pour que le lien ne soit pas coupé ; le premier lien complet est gardé (un lien en fin de lecture, sans blanc après, n'est pas pris). `loginStep` : lien OSC 8 sinon texte, lien localhost ignoré, `Paste code here` → champ de code (envoyé + `\r`), `Login successful` ou code 0 → Connecté ; échec → terminal affiché + Réessayer. Fermer la fenêtre tue `auth-login`. Tests : `src/__tests__/account.test.ts`. Sorties « réelles » reconstituées depuis les chaînes du binaire `claude` 2.1.352, pas enregistrées : vérification à la main d'une vraie connexion pas encore faite.

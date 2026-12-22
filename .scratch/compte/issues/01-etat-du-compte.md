# État du compte (`claude auth status`)

Status: done

Spec : [../spec.md](../spec.md), « État du compte ».

## Ce qu'on veut

- Rust : module `auth.rs`, commande `auth_status` (`claude auth status --json`, sans fenêtre), parse en `AuthStatus` (camelCase, champs facultatifs). Erreur si `claude` introuvable ou JSON illisible.
- Commande `auth_logout` (`claude auth logout`) : renvoie une erreur avec la sortie si le code n'est pas 0.
- Interface : `src/account.ts`, petit store (`useAccount()`, `refreshAccount()`), lu au démarrage.

## Vérifications

- Tests Rust du parse (connecté, non connecté, champs manquants, JSON invalide).
- `cargo test`, `npm run build`.

## Comments

- Fait. `src-tauri/src/auth.rs` (`auth_status`, `auth_logout`, `auth_login`, `parse_status`, `login_args`, tests), `src/account.ts` (store, `refreshAccount` au démarrage dans App). Erreurs `error.auth.failed` / `error.auth.unreadable`.

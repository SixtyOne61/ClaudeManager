# Compte Claude : connexion et déconnexion

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md). Décision liée : [ADR 0001](../../docs/adr/0001-terminal-integre-plutot-que-agent-sdk.md) (l'app lance le vrai `claude`, ne touche jamais aux identifiants).

## Objectif

Se connecter et se déconnecter de son compte Anthropic **depuis l'app**, sans ouvrir de terminal ni taper `/login` dans une conversation, et voir avec quel compte Claude Code tourne.

## Principes

- **Claude Code fait tout.** L'app lance `claude auth status --json`, `claude auth login` et `claude auth logout`. Elle ne lit, ne stocke ni ne transmet jamais de jeton : elle lit seulement l'état que `auth status` affiche (connecté, méthode, e-mail, organisation, offre).
- **Barre latérale légère.** Connecté : rien de plus dans la barre latérale. Non connecté : un bandeau « Non connecté · Se connecter » au-dessus des limites d'utilisation.
- **Le détail est dans Réglages › Compte** (nouvel onglet) : état, e-mail, organisation, offre, méthode, boutons.
- **Palette de commandes** : « Se connecter » ou « Se déconnecter », selon l'état.

## État du compte

- Backend : commande `auth_status` → `claude auth status --json` (≈ 0,1 s, sans réseau), lu en `AuthStatus { loggedIn, authMethod, apiProvider, email, orgName, subscriptionType }` (champs absents → `null`). `claude` introuvable ou sortie illisible → erreur affichée, pas « non connecté ».
- Lu au démarrage, à l'ouverture de Réglages › Compte, et après une connexion ou une déconnexion.

## Se déconnecter

- Bouton dans Réglages › Compte (et palette). Confirmation : « Les conversations ouvertes dans l'app ne pourront plus répondre tant que vous ne vous reconnectez pas. » Si un agent travaille, la confirmation le dit.
- `claude auth logout` (sans terminal), puis relecture de l'état.

## Se connecter : fenêtre habillée

Une fenêtre de l'app, pas un terminal brut. `claude auth login` tourne dans un terminal intégré **caché** (clé `auth-login`) ; l'app lit sa sortie et affiche des étapes :

1. **Choix** : « Abonnement Claude » (défaut, `--claudeai`), « Anthropic Console » (`--console`), « SSO » (`--sso`) ; e-mail facultatif (`--email`).
2. **Navigateur** : « Terminez la connexion dans votre navigateur. » Dès qu'une URL `https://…` apparaît dans la sortie : boutons **Ouvrir le lien** et **Copier le lien**.
3. **Code** : quand la sortie montre `Paste code here`, un champ « Collez le code affiché par le navigateur », envoyé au terminal (+ Entrée).
4. **Fin** : `Login successful.` ou fin du processus avec le code 0 → « Connecté », relecture de l'état, fermeture possible. Code non nul → « La connexion a échoué », avec **Réessayer**.

- **Afficher le terminal** (replié par défaut) : le vrai terminal, utilisable au clavier, au cas où Claude Code pose une question que l'app ne reconnaît pas.
- Fermer la fenêtre arrête `claude auth login`.
- La lecture de la sortie est une fonction pure (texte nettoyé des séquences ANSI → étape, URL), testée sur des sorties enregistrées.

## Hors périmètre

- Changer de compte sans se déconnecter, gérer plusieurs comptes.
- Détecter qu'une conversation a échoué faute de connexion (le bandeau suffit au prochain démarrage ou à la prochaine lecture de l'état).

# Réglage par projet et règles de décision

Status: ready-for-agent
Blocked by: 01

Spec : [../spec.md](../spec.md), « Conditions d'envoi » et « Causes d'arrêt »

## Ce qu'on veut

- **Réglage** dans l'onglet *Vérifications*, sous l'interrupteur du projet : une case « Envoyer les erreurs à Claude automatiquement » et « au plus N fois » (1 à 5, 2 par défaut). Grisé si les vérifications du projet sont coupées. L'aide dit que cela consomme des jetons sans clic.
- **Enregistré** avec les vérifications du projet. Une configuration existante reste coupée ; une valeur hors bornes est ramenée dans les bornes.
- **Décision pure**, sans effet : à partir du résultat des vérifications, du nombre d'envois déjà faits et de l'état de la conversation, elle rend *envoyer* ou *arrêter* avec la cause.
- **Tour sans fichier modifié** : aujourd'hui, le backend sort sans rien signaler quand il n'y a rien à lancer. Il doit pouvoir dire à l'interface que le tour est fini sans vérification, et si des fichiers ont été modifiés.
- Rien n'est encore envoyé dans ce ticket. La case n'est donc livrée aux utilisateurs qu'avec le ticket 03.

## Pistes

- `ProjectChecks` (`src-tauri/src/checks/mod.rs`) et son type dans `src/api.ts`. Penser à `is_empty`, sinon le réglage seul serait perdu.
- `run_turn` a plusieurs sorties anticipées : ne signaler que celles d'un tour réellement suivi.
- Décision dans un nouveau fichier `src/autoFix.ts`, sur le modèle de `src/notifications.ts`.

## Vérifications

- Tests Rust : configuration ancienne, bornes, réglage seul conservé, tour sans fichier modifié signalé.
- Tests TS : chaque condition d'envoi et chaque cause d'arrêt de la spec.
- `cargo test`, `npm test`, `npm run build`, `npm run i18n:check`.

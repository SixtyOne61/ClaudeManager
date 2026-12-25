# Vérifications de fin de tour lancées par l'app

Status: done
Blocked by: none

Spec : [../spec.md](../spec.md), section « Vérifications lancées par l'app »

## Pourquoi

Quand Claude lance lui-même les tests et le build, chaque commande lui fait relire tout le contexte, souvent pour apprendre que tout passe. Mesure sur 30 jours (décembre 2026) : 149 appels de vérification, au plus ~7 % du coût estimé.

## Ce qu'on veut

- **Réglage par projet** : une liste de vérifications (commande, dossier relatif à la racine, motifs de fichiers qui la déclenchent, validée ou non) et un interrupteur, coupé par défaut. Dans ce ticket, la liste se remplit à la main ; la détection vient au ticket 07.
- **Déclenchement** : à la fin d'un tour (hook `Stop`), si l'agent a modifié des fichiers pendant ce tour, l'app lance les vérifications validées dont un motif correspond à un fichier modifié. Un `.md` seul ne lance rien.
- **Fichiers modifiés** : outils d'édition du `.jsonl` (voir `vcs::changelist::edited_files`, à limiter au tour), complétés en git par la comparaison de l'arbre de travail entre le début et la fin du tour, car Claude modifie aussi des fichiers par le shell. En p4, les modifications faites par le shell ne sont pas vues : limite acceptée.
- **Exécution** : l'une après l'autre, dans le dossier de la conversation (son worktree s'il y en a un), sans fenêtre, 10 minutes au plus par commande. Deux conversations du même dossier ne vérifient pas en même temps. Un nouveau message de l'utilisateur interrompt les vérifications en cours : leur résultat serait périmé.
- **Affichage** dans la conversation : en cours (avec « Interrompre »), réussi, ou échoué avec la fin de la sortie dépliable. Rien n'est écrit dans le `.jsonl`.
- **Échec** : bouton « Envoyer les erreurs à Claude », qui envoie la commande, son code de sortie et la fin de la sortie (8 000 caractères au plus). Jamais d'envoi sans clic.
- **Commande impossible à lancer** (programme ou script introuvable) : affichée « à corriger », avec un lien vers le réglage, et non comme un échec des tests.
- **Consigne à Claude** : à la création d'une conversation d'un projet où c'est actif, lui dire que l'app lance ces commandes à la fin du tour et qu'il ne doit pas les lancer, sauf demande de l'utilisateur ou test ciblé utile pour déboguer. Passer par `additionalContext` du hook `SessionStart` (source `startup`) : la consigne reste dans la conversation et le prompt système ne change pas, donc le cache non plus.

## Hors périmètre

- Conversations lancées par la file du Chantier, reviewers et boucle de review : ni vérification de fin de tour, ni consigne. La file tourne sans surveillance, Claude doit y garder ses propres vérifications.
- La `checkCommand` du module Review reste telle quelle.

## Pistes

- `review/check.rs` sait déjà lancer une commande, l'arrêter avec ses enfants et couper sa sortie : le sortir du module Review pour le partager. Sa clé d'annulation est l'auteur de la review ; éviter les collisions.
- Réglage dans `ProjectPrefs` (`config.rs`), à côté de `vcs`.
- `run_hook` (`activity.rs`) n'écrit rien sur sa sortie aujourd'hui. Vérifier le format attendu par la version installée de Claude Code.
- Écrire un ADR : l'app lance des commandes sans clic à chaque tour, ce qui s'écarte de « l'app n'agit jamais d'elle-même ». Conditions : validation préalable, réglage par projet, aucun jeton dépensé sans clic.
- Ajouter **Vérification** à `GLOSSARY.md`.

## Vérifications

- Tests Rust : choix des commandes selon les fichiers modifiés, fichiers limités au tour, commande non validée jamais lancée, commande introuvable distinguée d'un échec, conversations de la file et reviewers exclus.
- Tests TS : états affichés, texte envoyé à Claude.
- `cargo test`, `npm test`, `npm run build`, `npm run i18n:check`, `devMock.ts` avec un succès et un échec.
- À la main : nouvelle conversation, modification d'un `.ts`, Claude ne lance pas les tests et l'app affiche le résultat.

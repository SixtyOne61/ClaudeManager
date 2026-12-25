# Coût en tokens : voir et dépenser moins

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Suggestion*, *Hand off*). Décisions : [ADR 0003](../../docs/adr/0003-analyse-de-fin-dans-le-terminal-integre.md) (durée de vie du cache). Origine : audit de décembre 2026.

## Objectif

L'app ne dépense presque rien elle-même ; le levier est d'aider l'utilisateur à voir ce qu'il dépense et à éviter les relectures sans cache. Tout se calcule localement à partir du `.jsonl` (`message.usage`) et de la ligne d'état : aucun appel réseau, aucun modèle.

## Principes

- Réutiliser `skills::cache_ttl_ms` / `cache_expired_on_large` (durée de vie du cache lue dans `usage.cache_creation`).
- Les chiffres sont des **jetons**, pas des euros (les forfaits ne facturent pas au jeton). Un équivalent en dollars au tarif de l'API peut être affiché en indication, désactivable.
- Les nouvelles règles passent par le moteur de suggestions (`suggestions.rs` + `src/suggestions.ts`), coupables dans les réglages.

## Tickets

| Ticket | Sujet | Statut |
| --- | --- | --- |
| 01 | Cache encore chaud : compte à rebours et alerte avant envoi | resolved |
| 02 | Tableau de bord d'usage | resolved |
| 03 | Poids du contexte de départ par projet | resolved |
| 04 | Suggestion « reprise sans cache » | resolved |
| 05 | Coût d'une review | resolved |
| 06 | Vérifications de fin de tour lancées par l'app | resolved |
| 07 | Détection automatique des vérifications d'un projet | ready-for-agent |
| 08 | Vérifications tenues à jour, et secours par Claude | ready-for-agent |

## Vérifications lancées par l'app

Tests, build et contrôles passent de Claude à l'app : un succès ne coûte aucun jeton, un échec n'envoie que la fin de la sortie, sur un clic (tickets 06 à 08).

- La détection se fait sans modèle : fichiers du projet, puis commandes déjà lancées dans les conversations passées. Une conversation de recherche n'est qu'un secours, au clic.
- Pas de skill : sa description pèserait sur chaque conversation, et son déclenchement dépendrait du modèle.
- L'app ne lance que des commandes validées par l'utilisateur, une fois par projet, puis à chaque commande ajoutée ou changée.
- La file du Chantier et les reviews ne sont pas concernées.

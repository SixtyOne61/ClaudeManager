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
| 01 | Cache encore chaud : compte à rebours et alerte avant envoi | ready-for-agent |
| 02 | Tableau de bord d'usage | ready-for-agent |
| 03 | Poids du contexte de départ par projet | ready-for-agent |
| 04 | Suggestion « reprise sans cache » | ready-for-agent |
| 05 | Coût d'une review | ready-for-agent |

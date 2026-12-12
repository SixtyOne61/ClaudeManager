# Commentaires faux, obsolètes ou mal placés

Status: needs-triage
Catégorie: bug (documentation) — Gravité: basse — CONFIRMÉ
Lignes supprimables: ~20

## Faux
- `lib.rs:480, 499`, `api.ts:853` : « erreur préfixée `SESSION_ACTIVE` » → code réel `actions.sessionActive`. `devMock.ts:1486/1495/1506` lève encore `"SESSION_ACTIVE: …"`, que `isUiError(e, ERR_ACTIVE)` ne reconnaît plus : en mode mock, « forcer » n'est jamais proposé.
- `lib.rs:189` « un thread par fichier » → au plus 8 threads par paquets.
- `lib.rs:1088-1090` « au plus une fois toutes les ~1,5 s » → c'est un anti-rebond de fin de rafale : tant qu'une conversation écrit à < 1,5 s d'intervalle, `sessions-changed` n'est jamais émis (à juger : peut-être un vrai bug de rafraîchissement).
- `actions.rs:331-333` : le manifeste `*.archive.json` « permet la restauration sans config.json » → aucun code ne le relit (voir ticket 22).
- `review/mod.rs:45` « `/review` est intercepté » → `/pair-review`. `review/mod.rs:38` « et bornes » → aucune borne.
- `usage.rs:218` « jetons lus + sortie » → le poids additionne entrée + cache écrit + cache lu + sortie.
- `handoff.rs:16-17` : `successor_of` « lu dans les deux sens » → seulement par les tests.
- `queueRunner.ts:16-17` « jamais à l'aveugle » (ticket 07).
- `Settings.tsx:1-8` : décrit la règle « Conversation ancienne » qui n'existe plus ; omet l'onglet Langue.
- `api.ts:2` « toutes les opérations sur disque passent par ces fonctions » → 14 `invoke` directs ailleurs.
- `api.ts:757` « `ReviewerAgent.usable` » → fonction `reviewerAgentUsable`.
- `TerminalTabs.tsx:278` « Seuil (jetons) » → pourcentage.
- `tabGroups.ts:42` « onglets sans `id` » → prédicat `isRemoved`.
- `GlobalSearch.tsx:14-15` « (ticket 05) pourra y faire défiler » → déjà fait.
- `ConversationFooter.tsx:39` : libellé « Mettre un prompt en attente » → « Préparer un prompt ».

## Doc collée au mauvais élément
`vcs/p4.rs:288-291` (doc de `changelist_of_files` sur `is_pending`) ; `api.ts:750, 832, 936` ; `App.tsx:691-696, 877-881, 925` ; `TerminalView.tsx:162-163, 372-377`.

## Renvois à des tickets terminés
`pty.rs:4` « pour les tickets suivants », `activity.rs:77`, `conversation.rs` (« ticket 05 », « conversation-vivante 06/09 »).

## Écarts au GLOSSARY
« prompt en attente » (à éviter → « futur prompt ») ×14 : App.tsx:260, 711, 724, 1832 ; api.ts:88, 103 ; ProjectView:103, 105, 142 ; Sidebar:1024, 1079 ; TerminalTabs:251 ; PendingPrompts.tsx:72 ; ConversationFooter.tsx:39. « session » au lieu de « conversation » : actions.rs:14, 331, 365 ; activity.rs:73, 96 ; sessions.rs:1.

## Divers
`project_settings.rs:1-2` en-tête en `//` au lieu de `//!` ; `lib.rs:1-5` liste de commandes incomplète.

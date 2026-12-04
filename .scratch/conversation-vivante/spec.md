# Conversation vivante : rattraper Claude Desktop et le terminal

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md) (*Conversation*, *État*, *Terminal intégré*, *Suggestion*). Décisions : [ADR 0001](../../docs/adr/0001-terminal-integre-plutot-que-agent-sdk.md), [ADR 0002](../../docs/adr/0002-observer-la-messagerie-de-claude-code.md). Origine : audit de décembre 2026.

## Objectif

L'interface de conversation est lue dans le `.jsonl`, qui n'est écrit qu'à la fin de chaque bloc : pendant un tour, l'utilisateur ne voit rien bouger alors que le terminal intégré, lui, s'anime. Plusieurs informations écrites par Claude Code sont aussi ignorées (raisonnement, sous-agents, liste de tâches). On veut une conversation qui donne le même ressenti « en direct » que Desktop, sans quitter le principe de l'ADR 0001 (le vrai `claude` dans un terminal intégré, l'app ne fait qu'observer et taper après un geste de l'utilisateur).

## Principes

- **Observer, pas transporter.** Toutes les informations viennent du `.jsonl`, des hooks ou de la sortie du terminal intégré. Aucun appel à un modèle.
- **Lecture tolérante.** La sortie du terminal et le format du `.jsonl` ne sont pas des interfaces stables : si un motif n'est pas reconnu, l'élément ne s'affiche pas (jamais d'erreur bloquante).
- **Rien d'actif sans geste.** Une notification ou un bandeau n'agit jamais seul.
- **Chaque réglage nouveau** va dans `config.rs` (`#[serde(default)]`, pas de changement de `CONFIG_VERSION` sauf nécessité), `src/api.ts` et l'onglet adapté de `Settings.tsx`.
- **Textes** dans `src/i18n/fr/*`, `npm run i18n:check` doit passer. **Faux backend** (`src/devMock.ts`) mis à jour pour que la fonctionnalité soit visible dans `npm run dev`.

## Tickets

| Ticket | Sujet | Statut |
| --- | --- | --- |
| 01 | Bandeau d'activité « Claude réfléchit » lu dans le terminal | resolved |
| 02 | Notifications système, désactivables | resolved |
| 03 | Raisonnement repliable | ready-for-agent |
| 04 | Liste de tâches (TodoWrite) épinglée | ready-for-agent |
| 05 | Coloration syntaxique des blocs de code | ready-for-agent |
| 06 | Sous-agents dépliables | ready-for-agent |
| 07 | Palette de commandes (Ctrl+K) | ready-for-agent |
| 08 | Export Markdown d'une conversation | ready-for-agent |
| 09 | Dupliquer une conversation (fork) | ready-for-agent |
| 10 | Autocomplétion `@fichier` dans la zone de saisie | ready-for-agent |
| 11 | Demandes de permission en cartes dans la conversation (ADR 0008) | ready-for-agent |
| 12 | Instance unique de l'app (clic sur une notification) | ready-for-agent |
| 13 | Questions `AskUserQuestion` en carte | ready-for-agent |

## Hors périmètre

- « Revenir ici » (rewind) sur un message ancien : `/rewind` ouvre un menu du terminal difficile à piloter de façon fiable. À reprendre après le ticket 11 si la lecture de boîtes du terminal se généralise.
- Rendu Mermaid et images dans les réponses (la politique de sécurité interdit `img`/`svg` dans le Markdown ; à décider à part).
- Vue côte à côte de deux conversations.

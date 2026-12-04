# Performance de l'interface

Vocabulaire : voir [GLOSSARY.md](../../GLOSSARY.md). Origine : audit de décembre 2026.

## Objectif

Garder l'interface fluide sur les longues conversations (jusqu'à 4 Mo de `.jsonl` affichés, des milliers d'éléments), avec beaucoup d'onglets ouverts et des agents qui écrivent en continu.

## Constats

- `ConversationView` dessine tous les blocs ; `groupEntries` refait le regroupement complet à chaque ajout et `[...d.entries, ...c.entries]` recopie tout le tableau.
- Les résultats d'outils (jusqu'à 20 000 caractères chacun) sont envoyés à l'interface avant d'être dépliés.
- Chaque `sessions-changed` relance un scan et redessine tout `App.tsx` (1 559 lignes, état global).
- La sortie des terminaux passe par `app.emit("pty-output")`, diffusée en JSON à toutes les fenêtres.
- Lecture de la conversation toutes les 3 s en plus de la surveillance ; lecture d'écran toutes les 150 ms (`CONFIRM_POLL_MS`) ; cache Markdown vidé en bloc à 2 000 entrées.

## Principes

- Mesurer avant / après (temps de rendu React Profiler ou `performance.now()` autour du rendu, nombre de nœuds DOM) et noter les chiffres dans les commentaires du ticket.
- Aucune régression visible : défilement collé en bas, recherche globale qui défile jusqu'au message, modification du dernier message.

## Tickets

| Ticket | Sujet | Statut |
| --- | --- | --- |
| 01 | `content-visibility` et regroupement incrémental | ready-for-agent |
| 02 | Résultats d'outils chargés au dépliage | ready-for-agent |
| 03 | Sortie des terminaux par `ipc::Channel` | ready-for-agent |
| 04 | Lectures périodiques et cache Markdown | ready-for-agent |
| 05 | Découper l'état d'`App.tsx` | ready-for-agent |

## Hors périmètre

- Virtualisation complète de la liste (à envisager seulement si le ticket 01 ne suffit pas).

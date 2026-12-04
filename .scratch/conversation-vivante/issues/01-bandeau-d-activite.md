# Bandeau d'activité « Claude réfléchit » lu dans le terminal

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Constat

Le texte n'apparaît dans la conversation qu'une fois le bloc écrit dans le `.jsonl` (`src/conversation.ts`, lecture sur `conversation-changed` + toutes les 3 s). Pendant un long raisonnement ou un outil lent, rien ne bouge. Le terminal intégré affiche pourtant l'indicateur de Claude Code, par exemple `✻ Thinking… (12s · ↓ 1.2k tokens · esc to interrupt)` (verbe variable : *Thinking*, *Pondering*, *Crafting*…).

## Ce qu'on veut

- Une fonction pure (ex. `src/activityLine.ts`) qui lit l'indicateur dans du texte de terminal débarrassé des séquences d'échappement : verbe, secondes écoulées, jetons (↑/↓ et nombre, `k` compris), présence de « esc to interrupt ». Repartir de `plainText` / du principe de `ConversationFooter.tsx` (lecture de l'indicateur de mode via `watchPtyOutput`).
- Un bandeau discret en bas de la conversation, au-dessus de la zone de saisie, visible seulement pendant que l'**État** est *en cours* : icône animée, verbe traduit génériquement (« Claude réfléchit… »), durée, jetons. Mis à jour au plus 4 fois par seconde.
- Si l'indicateur n'est pas reconnu : bandeau minimal « Claude travaille… » avec la durée comptée par l'app depuis le passage à *en cours*.
- Disparaît dès que l'état n'est plus *en cours*.

## Vérifications

- Tests unitaires de l'analyse (plusieurs verbes, avec ou sans jetons, `1.2k`, séquences ANSI au milieu). Voir le ticket qualite-diffusion/01 pour Vitest ; s'il n'est pas encore fait, ajouter Vitest minimal (`npm test`).
- `npm run build`, `npm run i18n:check`.
- `devMock.ts` : le faux terminal émet un indicateur pendant un tour simulé ; bandeau visible dans `npm run dev`.

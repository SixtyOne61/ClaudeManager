# Bandeau d'activité « Claude réfléchit » lu dans le terminal

Status: resolved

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

## Comments

- Analyse pure : `src/activityLine.ts` (`parseActivityLine`, et `plainText` déplacé depuis `ConversationFooter.tsx`, qui l'importe désormais). Lecture tolérante : symbole facultatif (· ✢ ✳ ✶ ✻ ✽ *…), verbe suivi de `…` ou `...`, parenthèse facultative ou coupée ; durée `12s`, `1m 5s`, `1h 2m 3s` ; jetons `↑`/`↓` avec `k`, `M` ou séparateur `,`. Sans symbole, une parenthèse reconnaissable (durée, jetons ou « esc to interrupt ») est exigée. Tests : `src/__tests__/activityLine.test.ts`.
- Bandeau : `src/components/ActivityBanner.tsx`, monté dans `TerminalView.tsx` juste au-dessus de la zone de saisie, seulement quand `activityDisplay(activity) === "running"` et que `claude` tourne : hors de l'état *en cours*, rien n'observe la sortie. Tampon des 4000 derniers caractères, analysé au plus 4 fois par seconde (minuterie de 250 ms, rendu seulement si l'affichage change). La durée lue continue d'avancer entre deux lectures (Claude Code ne redessine parfois que les cellules qui changent) ; indicateur jamais reconnu : « Claude travaille… » et durée comptée depuis l'affichage du bandeau. Le verbe d'origine est dans l'info-bulle.
- `devMock.ts` : un tour simulé dure 5 s (au lieu de 2,5 s) et le faux terminal redessine « ✻ Pondering… (Ns · ↓ x.xk tokens · esc to interrupt) » toutes les 250 ms.
- Non vérifié : le format exact de l'indicateur de la version de Claude Code installée (aucun exemple réel dans le dépôt) ; à contrôler avec un vrai tour. Pas vu non plus dans `npm run dev` (aucun serveur lancé).

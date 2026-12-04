# Lectures périodiques et cache Markdown

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- `src/conversation.ts` : la lecture de secours passe de 3 s à 15 s quand l'état n'est pas *en cours* (la surveillance des fichiers suffit) ; 3 s pendant un tour.
- `TerminalView.tsx` : la lecture d'écran à 150 ms (`CONFIRM_POLL_MS`) et à 400 ms (`TRUST_POLL_MS`) ne tourne que lorsqu'elle peut servir (après l'envoi d'une commande qui peut demander une confirmation, au lancement pour la confiance) et s'arrête d'elle-même. Documenter ce qui est déjà le cas.
- `markdown.ts` : cache LRU (`Map` réordonnée à la lecture) au lieu du vidage complet.

## Vérifications

- `npm run build`. Contrôler que `/model` en cours de conversation affiche toujours la carte de confirmation (dans `npm run dev` si le faux terminal la simule).

## Comments

- Fait le 2026-12-04.
  - `conversation.ts` : relecture de secours toutes les 3 s pendant un tour (`state === "running"`), 15 s sinon ; un tour qui commence reprogramme aussitôt la relecture (abonnement à `activity`). Mesuré dans `npm run dev` : 15 s d'écart entre deux `conversation_read` hors tour.
  - `TerminalView.tsx` : rien à changer, c'était déjà le cas ; documenté en tête des constantes. La lecture de confiance ne tourne qu'après `Launch` et s'arrête à l'affichage de la question, au premier hook ou après 60 s ; celle de la confirmation ne tourne qu'après une commande silencieuse et s'arrête quand la boîte disparaît ou après 3 s ; celle de la permission seulement pendant une permission en attente.
  - `markdown.ts` : cache LRU (lecture = remise en fin de `Map`, la plus ancienne sort au-delà de 2000).
  - Non vérifié : la carte « Switch model? » après `/model`, car le faux terminal de `devMock.ts` ne simule pas cette boîte (le code de cette lecture n'a pas changé).

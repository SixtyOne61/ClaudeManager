# Lectures périodiques et cache Markdown

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- `src/conversation.ts` : la lecture de secours passe de 3 s à 15 s quand l'état n'est pas *en cours* (la surveillance des fichiers suffit) ; 3 s pendant un tour.
- `TerminalView.tsx` : la lecture d'écran à 150 ms (`CONFIRM_POLL_MS`) et à 400 ms (`TRUST_POLL_MS`) ne tourne que lorsqu'elle peut servir (après l'envoi d'une commande qui peut demander une confirmation, au lancement pour la confiance) et s'arrête d'elle-même. Documenter ce qui est déjà le cas.
- `markdown.ts` : cache LRU (`Map` réordonnée à la lecture) au lieu du vidage complet.

## Vérifications

- `npm run build`. Contrôler que `/model` en cours de conversation affiche toujours la carte de confirmation (dans `npm run dev` si le faux terminal la simule).

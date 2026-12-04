# `content-visibility` et regroupement incrémental

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- CSS : `content-visibility: auto` + `contain-intrinsic-size: auto <hauteur estimée>` sur chaque bloc de premier niveau de `.conversation-inner` (bulle utilisateur, tour de Claude, notice, message). Vérifier que le défilement collé en bas, `scrollIntoView` de la recherche globale et le surlignage `search-focused` marchent toujours.
- `groupEntries` incrémental : quand de nouveaux éléments s'ajoutent à la fin, seul le dernier bloc (tour de Claude en cours) est recalculé ; les blocs précédents gardent la même identité d'objet, pour que `memo` évite leur rendu. Un `reset` recalcule tout.
- Composants des blocs (`UserBubble`, `ClaudeTurn`, `CrossMessage`) en `memo` avec des props stables.
- Les résultats d'outils arrivés plus tard rattachent leur action sans recréer les autres blocs.

## Vérifications

- Tests unitaires du regroupement incrémental (égal au regroupement complet, identités conservées).
- Mesure avant / après sur une conversation fictive de 3 000 éléments dans `npm run dev` (ajouter au besoin un scénario « grosse conversation » dans `devMock.ts`).
- `npm run build`.

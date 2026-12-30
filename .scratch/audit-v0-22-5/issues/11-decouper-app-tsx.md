# Découper App.tsx

Status: done
Blocked by: none

Spec : [../spec.md](../spec.md)

Catégorie : sanity.

## Constat

`src/App.tsx` fait 2 018 lignes, et 1 961 au moment du ticket `code-review/36`, qui a déjà sorti la navigation, les lancements et les toasts. Les actions y sont toujours.

## Proposition

Extraire sans changer le comportement, un commit par morceau :

1. le hand off ;
2. archiver, restaurer et mettre à la Corbeille, à l'unité et en groupe ;
3. projets et catégories.

Ranger au passage le commentaire de `updateConfig`, placé au-dessus de `checkSearches`.

## Décision

En une fois, maintenant (30 décembre 2026).

## Fait

- `src/actions/handoff.ts`, `archives.ts` (conversations, projets et hubs) et `projects.ts` (projets et catégories). `App` crée ces actions à chaque rendu, donc elles voient les mêmes valeurs qu'avant.
- Code déplacé tel quel ; `App.tsx` passe de 2 018 à environ 1 700 lignes.
- Restent dans `App.tsx` : lancements, onglets, autres actions des hubs, palette et boîtes de dialogue.

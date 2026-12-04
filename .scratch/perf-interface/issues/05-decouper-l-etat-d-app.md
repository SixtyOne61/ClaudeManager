# Découper l'état d'`App.tsx`

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Sortir d'`App.tsx` l'état qui change souvent dans des stores dédiés (`useSyncExternalStore`, comme `src/sleep.ts`) : résultat du scan (projets / conversations), état d'activité, suggestions. Les composants s'abonnent à la partie qui les concerne.
- `Sidebar` et `ProjectView` en `memo`, avec des callbacks stables (`useCallback`) ; un `sessions-changed` qui ne change qu'une conversation ne redessine pas la barre latérale entière (garder les objets inchangés : comparer par `modified_ms`/`file_size` avant de remplacer).
- Pas de changement de comportement ; refactorisation par petites étapes, chaque étape compilant.

## Vérifications

- `npm run build`. Mesure (React Profiler) du nombre de composants redessinés lors d'un `sessions-changed` avant / après, notée ici. Parcours complet à la main dans `npm run dev` : barre latérale, glisser-déposer, sections, onglets, recherche, réglages.

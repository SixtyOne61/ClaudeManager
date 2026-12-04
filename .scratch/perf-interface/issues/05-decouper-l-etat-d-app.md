# Découper l'état d'`App.tsx`

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Sortir d'`App.tsx` l'état qui change souvent dans des stores dédiés (`useSyncExternalStore`, comme `src/sleep.ts`) : résultat du scan (projets / conversations), état d'activité, suggestions. Les composants s'abonnent à la partie qui les concerne.
- `Sidebar` et `ProjectView` en `memo`, avec des callbacks stables (`useCallback`) ; un `sessions-changed` qui ne change qu'une conversation ne redessine pas la barre latérale entière (garder les objets inchangés : comparer par `modified_ms`/`file_size` avant de remplacer).
- Pas de changement de comportement ; refactorisation par petites étapes, chaque étape compilant.

## Vérifications

- `npm run build`. Mesure (React Profiler) du nombre de composants redessinés lors d'un `sessions-changed` avant / après, notée ici. Parcours complet à la main dans `npm run dev` : barre latérale, glisser-déposer, sections, onglets, recherche, réglages.

## Résolution

- `src/scanStore.ts` : le résultat du scan sort d'`App.tsx` (`useSyncExternalStore`). `mergeScan` garde les objets inchangés (conversation identique si `modifiedMs`, `fileSize` et les champs calculés n'ont pas bougé, worktree compris) ; un scan identique ne notifie personne. Testé dans `src/__tests__/scanStore.test.ts`.
- La Map `projects` d'`App` est conservée quand tous ses projets sont les mêmes objets (nouvelles conversations provisoires comprises).
- `src/useStable.ts` : fonctions stables (`stable.fn`, `stable.group` pour les actions des hubs) qui appellent la version du dernier rendu ; utilisées pour tout ce qu'`App` passe à `Sidebar` et `ProjectView`.
- `Sidebar`, `ProjectView`, `ProjectRow` (compteurs d'activité comparés par valeur) et `ConversationRow` en `memo`.
- Les tableaux `items` des `SortableContext` de la barre latérale gardent leur identité (`useSameIds`) : dnd-kit recrée sinon son contexte et redessine toutes les lignes triables.
- Activité et suggestions étaient déjà des stores ; les suggestions ignorent désormais une émission identique du backend (réémise à chaque recalcul).
- Faux backend (`npm run dev`) : `scan` renvoie une copie neuve comme le vrai JSON, et `__devTouchSession(id?)` dans la console simule une écriture de Claude Code + `sessions-changed`.

## Mesure

Faux backend, projet JeuDeCartes affiché, `__devTouchSession()` sur une conversation de SiteVitrine (autre projet). Nombre de composants dont le rendu a été exécuté, compté par un crochet `__REACT_DEVTOOLS_GLOBAL_HOOK__` temporaire (drapeau `PerformedWork` par commit) :

| | Commits | Composants redessinés |
| --- | --- | --- |
| Avant | 3 (App + 2 émissions de suggestions identiques) | 593 (201 + 196 + 196) |
| Après | 1 (App) | 94 |

`ProjectView` ne se redessine plus quand une conversation d'un autre projet change. Reste dans le commit d'`App` : l'enveloppe de la barre latérale et une partie des lignes de projet, redessinées par les contextes internes de dnd-kit (`useSortable`), pas par leurs props.

Parcours à la main dans `npm run dev` : sélection de projets, mise à jour d'une conversation affichée, ouverture d'onglets depuis la vue projet et depuis l'onglet Conversations, glisser-déposer d'une conversation entre sections et d'un projet entre catégories, recherche globale et ouverture d'un résultat, réglages, onglet Hubs et vue Hub. Aucune erreur console.

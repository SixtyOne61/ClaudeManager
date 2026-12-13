# App.tsx (1 961 lignes) : composant-dieu, états éclatés, re-rendus de tous les onglets

Status: done
Catégorie: feature-mal-gérée — Gravité: moyenne — À discuter
Lignes supprimables: ~180 (plomberie)

## Diagnostic
- ~20 useState, ~22 useEffect, ~12 useRef ; refs miroir réassignées à chaque rendu (`configRef`, `updateConfigRef`, `closeReviewerTabRef`, `archiveReviewerRef`, `queueHost`, `notifyTarget`, `dialogOpen`) = état qui devrait vivre dans un store (cause du ticket 11).
- **Navigation** sur 4 états modifiés à la main (`selection`, `searchOpen`, `searchFocus`, `activeTerminal`) par 8 points d'entrée ; Ctrl+Maj+F ne remet pas `searchFocus` à zéro et ignore une boîte de dialogue ouverte (contrairement à Ctrl+K) ; deux effets corrigent ensuite `selection`.
- **Lancement d'une conversation** éclaté en 7 maps (`placeIn`, `joinHub`, `copies`, `pending` ; `newWorktrees`, `forkSources`, `newNames` dans pty.ts, jamais vidées) que `terminalStarted`/`dropIfEmpty` nettoient à la main.
- **Prop drilling** App → TerminalStack (simple relais, StackProps) → TerminalView (22 props) ; rien n'est mémorisé : chaque toast/scan/sauvegarde redessine tous les onglets ; `suggestionActions={{…}}` neuf à chaque rendu rend inutile le `useMemo` de `bannerActions`.
- **Règles métier dans des effets** : désarchivage d'un projet (l.407-415, effet → updateConfig → effet), fusion pending/copies sur 7 champs (l.345-368), `chantierProjects` relancé à chaque scan.

## Pistes
Store de config ; reducer `view` ; enregistrement unique `PendingLaunch` ; contexte `ConversationHost` + `memo(TerminalView)` ; désarchivage et prune dans `scan` côté Rust avec la config jointe au résultat.

## Fait
- Navigation : un seul état `View` et `viewReducer` (src/view.ts, testé). Les 8 points d'entrée passent par les mêmes règles ; la sélection suit l'onglet affiché au moment où on l'ouvre (plus d'effet correcteur). Ctrl+Maj+F remet le résultat repéré à zéro et ne s'ouvre plus par-dessus une boîte de dialogue (même écouteur que Ctrl+K). Chantier sans module / hub disparu : `shownSelection`, dérivée.
- Lancement : `placeIn` + `joinHub` + `pending` fusionnés dans un seul enregistrement `PendingLaunch` (section, ticket et hub passés en options à `startNewConversation`, plus de mutation après coup). Dans pty.ts, les 3 maps deviennent `prepareNewSession` / `forgetNewSession`, vidées quand le fichier apparaît ou quand la conversation est abandonnée. `copies` est conservée à part : elle dure toute la session de l'app.
- Refs miroir supprimées (`closeReviewerTabRef`, `archiveReviewerRef`, `queueHost`, `notifyTarget`, `dialogOpen`) : `useStable().get(clé)` donne l'enveloppe stable dès l'abonnement.
- Toasts sortis d'App (src/toasts.ts + components/Toasts.tsx) : un toast ne redessine plus l'app.
- Terminaux : un seul objet `ConversationHost` stable ; `TerminalStack` n'a plus que 8 props et chaque terminal est mémorisé (`TerminalSlot`). `suggestionActions` est stable, donc le `useMemo` de `bannerActions` sert de nouveau.
- Désarchivage d'un projet fait par `scan` côté Rust (`config::wake_archived_projects`, testé), sous le même verrou que `prune_pending_prompts` ; il ignore les conversations archivées, donc un scan lu avant l'archivage ne réveille plus le projet. `ScanResult.config` renvoie la config quand le scan l'a modifiée (appliquée par `rescan`).
- Fusion pending/copies : comparaison par identité du projet du scan au lieu de 7 champs. `chantierProjects` n'est relancé que si la liste des dossiers change.

## Reste
- Les 22 props de `TerminalView` sont inchangées (ses automates relèvent du ticket 41).
- Config jointe au scan seulement quand le scan la modifie ; la fusion par champ côté Rust est l'objet du ticket 37.

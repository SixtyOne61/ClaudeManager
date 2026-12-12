# App.tsx (1 961 lignes) : composant-dieu, états éclatés, re-rendus de tous les onglets

Status: needs-triage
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

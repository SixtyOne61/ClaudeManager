# `content-visibility` et regroupement incrémental

Status: resolved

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

## Comments

Fait :

- **Regroupement incrémental** (`src/conversation.ts`) : `regroup(prev, entries)` renvoie un `Grouping` (éléments, blocs, résultats par appel, bloc de chaque appel, tour ouvert). Si `entries` prolonge `prev.entries` (mêmes objets au début et à la fin de l'ancienne partie, ce que fait `useConversation`), seule la suite est regroupée ; sinon (`reset`, fichier raccourci) tout est recalculé. Copie à l'écriture : seuls le tour de Claude en cours et le bloc dont une action reçoit un résultat en retard sont recréés (et, dedans, le groupe d'actions touché) ; les autres blocs, textes et groupes gardent leur objet. `prev` n'est jamais modifié (sans risque avec le double rendu de StrictMode). `groupEntries(entries)` = `regroup(null, entries).blocks`, même résultat qu'avant.
- **`ConversationView`** : garde le dernier `Grouping` dans une ref. `UserBubble`, `ClaudeTurn`, `CrossMessage` et une nouvelle `Notice` sont en `memo` ; `UserBubble` reçoit `editable` (seulement pour le message modifiable, sinon null) et un `onEdit` stable (relais par ref : `startEdit` de `TerminalView` change à chaque rendu).
- **CSS** : `content-visibility: auto` + `contain-intrinsic-block-size: auto 80px` (220px pour un tour de Claude) sur les blocs de premier niveau de `.conversation-inner`. Le bloc rogne ce qui déborde de lui (containment) : `.conv-claude` et `.conv-user` ont `padding: 8px; margin: -8px` (mise en page inchangée) pour garder entier le cadre `search-focused` (décalé de 4px) et le survol des lignes d'actions (`margin-left: -6px`).
- **Collé en bas** : un `ResizeObserver` sur `.conversation-inner` remet en bas quand le contenu change de taille (les derniers blocs ne prennent leur vraie hauteur qu'après le premier défilement en bas). **Recherche globale** : après `scrollIntoView`, second recentrage deux images plus tard (blocs traversés dessinés à leur vraie taille).
- **Tests** : `src/__tests__/groupEntries.test.ts` (7 tests) : égal au regroupement complet d'avant (référence recopiée dans le test) pour tous les découpages en paquets ; résultats en retard, avant leur appel, après la fin du tour ; identités conservées ; `prev` intact ; `reset` ; grosse conversation.
- **Mode dev** : conversation « Grosse conversation (3 000 éléments) » dans le projet Scripts (`bigTranscript` dans `devMock.ts`) ; un message envoyé y ajoute une réponse fictive en plusieurs fois (regroupement incrémental en direct).

Mesures (Vitest sous Node, 3 003 éléments → 462 blocs, moyenne sur 300 appels) :

- regroupement complet d'avant : 0,38 ms ; nouveau regroupement complet (première lecture, `reset`) : 1,1 ms ;
- ajout de 10 éléments à la fin : 0,16 ms, et surtout 461 blocs sur 462 gardent leur objet : seul le dernier tour est redessiné par React (avant : tous les blocs étaient recréés et `ClaudeTurn` / `UserBubble` / `CrossMessage` n'étaient pas en `memo`).

À vérifier à la main (`npm run dev`, conversation « Grosse conversation ») — pas de serveur de dev lancé ici, donc pas de mesure de temps de rendu ni de nombre de nœuds DOM :

- temps de rendu à l'ouverture et à l'arrivée d'une réponse (React Profiler), avant / après ;
- ouverture : la vue arrive collée en bas et y reste pendant l'arrivée de la réponse fictive ;
- défilement vers le haut : pas de saut visible quand les blocs prennent leur vraie hauteur (la barre de défilement peut changer un peu de taille : hauteurs estimées) ;
- recherche globale : défile jusqu'au message (lignes 3 et 8 de la démo) et le cadre `search-focused` est entier ;
- modification du dernier message (crayon) et bulle « remplacée » ;
- survol des lignes d'actions et blocs de commande ▶ (`CodeRunner`) dans un tour.

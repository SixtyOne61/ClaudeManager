# Petits utilitaires TS recopiés et composants servant de bibliothèques

Status: done
Catégorie: redondance — Gravité: basse — CONFIRMÉ
Lignes supprimables: ~150

## Constat
- **Jetons ×3** : ActivityBanner.tsx:36 `tokenCount`, ConversationFooter.tsx:99 `tokens` (importé par ConversationView), UsageView.tsx:50 `formatTokens` (importé par ReviewCost) — trois rendus différents.
- **Âges ×3** : UsageLimits.tsx:21 `formatAge`, suggestions.ts:168 `formatAge` (même nom, autre comportement), util.ts `relativeDate` ; + 6 clés i18n `app.limits.*Ago` à supprimer.
- **Nom de projet** recodé ×4 (ArchivesView:31/37/46, GlobalSearch:88, UsageView:106) alors que `util.projectName` existe ; **nom de fichier** ×5 (attachments.ts `baseName`, ConversationActions:48, ReviewWindow, SkillProposals, util, highlight).
- `sleep` (handoff.ts et queueRunner.ts ; turns et analysis l'importent de handoff) ; `clamp` ×2 + bornages à la main ×4 ; numéro de ticket sur 2 chiffres ×4 (board, QueuePanel, queueRunner, queue).
- Relecture `.jsonl` avec réessais ×3 : handoff.ts, skills/analysis.ts, review/turns.ts `readWithRetry`.
- `unframe` + regex TOP/RULE identiques dans permissionPrompt.ts et questionPrompt.ts ; séquences flèches/Entrée de terminalPrompt.ts doublent questionPrompt.
- `messageKey` (conversation.ts) réécrit dans grill.ts ; `isConflict` (ReviewerAgentsEditor:46) au lieu de `isUiError` ; `isUiError`/`uiErrorText` parsent chacun le même JSON (api.ts).
- `ask(…, { title, kind: "warning", okLabel, cancelLabel })` ×14 (App.tsx ×12, Sidebar, ProjectView) → `confirmWarning`.
- Préférences localStorage + try/catch recopiées (ReviewWindow.tsx, ReviewSettings.tsx) → `storedPref`.
- `ChunkMeta` / `ConversationMeta` (conversation.ts:98-145) mêmes champs → `Omit<…> & {…}`.
- App.tsx : `titleOf` de ChantierView refait `conversationTitle` ; `find(p => p.sessions.some(...))` ×3 alors que `findSession` existe ; filtre « projet visible » ×2 (+ Sidebar:241) ; tri par `rank` ×2.
- Grill.tsx `scrollToQuestion` ≈ GlobalSearch `useScrollToFocus` ; Grill.tsx:175 `freeText: true` redondant avec `onFreeText()`.
- PermissionCard / QuestionCard : même pied « Ouvrir le terminal » + Échap → coquille `PromptCard`.
- Dialogs.tsx : champ « nom de worktree » identique dans deux dialogues.
- CSS : `.conv-input` ×3, `.conv-input textarea` ×2, `.session-row` ×3, `.session-row.overlay` ×2, `.conv-user` ×2 redéfinis.

## Piste
`format.ts` (jetons, âges, usd, noms), `async.ts` (sleep, readWithRetry), `screen.ts` (unframe, touches). Les composants n'exportent plus que des composants.

## Fait
- `format.ts` (jetons, usd, dates, durées, `baseName`, `projectLabel`/`projectName`), `async.ts` (`sleep`, `readWithRetry` avec abandon), `screen.ts` (`BOX_TOP`, `unframe`, touches, `moveKeys`), `prefs.ts` (`readPref`/`loadPref`/`savePref`), `confirm.ts` (`confirmWarning`, 19 appels), `scrollFocus.ts` (`scrollAndFlash`, `useScrollToFocus`), `components/PromptCard.tsx`, `clampInt` et `projectShown` (util.ts), `sortBySessionOrder` (tabGroups.ts).
- Rendus unifiés : jetons au format compact Intl partout (bandeau d'activité et pied compris) ; ancienneté des limites via `relativeDate` (clés `app.limits.*Ago` supprimées) ; relectures du `.jsonl` : 6 essais partout (l'analyse en faisait 5).

# ~57 exports/types exportés utilisés seulement dans leur fichier

Status: done
Catégorie: code-mort — Gravité: basse — CONFIRMÉ (knip + grep)
Lignes supprimables: 0 (mots-clés `export` à retirer)

## Constat
Sortie knip triée : aucun n'est mort, ce sont des `export` en trop (utilisés seulement dans leur fichier, ni ailleurs ni par les tests), sauf `pty.anyTerminalRunning` (ticket 22).

- Valeurs : `api.uiErrorText`, `cacheWarning.FALLBACK_CONTEXT_WINDOW`, `ConversationActions.mcpName`, `Grill.scrollToQuestion`, `Hubs.HUB_DROP_PREFIX/AddExecutorButton`, `PendingPrompts.PendingPromptEditor`, `UsageLimits.formatReset/formatAge/level/theoreticalPct`, `UsageView.formatUsd`, `conversation.conversationApi`, `handoff.handoffUnavailable/markHandoffCreating`, `i18n/translate` (8 fonctions), `chantier/queue.isForHuman/BASE_REVIEWER_NAME`, `chantier/settings.chantierSettings`, `ReviewCost.useReviewCost`, `review/diff.diffWords`, `review/loop.queueOutcome`, `review/turns.talk`, `newMarker.lastSeen/markSeen`, `permissionPrompt.sameBox/samePermissionPrompt`, `questionPrompt.QUESTION_STEP_MS`, `scanStore.getScan` (son en-tête la liste comme API), `sections.DEFAULT_SECTION_NAME/isDefaultSection/conversationPrefs`, `sleep.sleepDelayMs/inActiveHub`, `startWeight.START_WEIGHT_SAMPLE`, `suggestions.EVT_SUGGESTIONS/RULE_*/formatAge`, `usage.PRICES/ZERO/addTokens/dayKey`, `util.textColorFor`, `ConversationView.CacheGuard`.
- Types : les 28 listés par knip (api.ts ×7, questionPrompt ×4, suggestions ×4, …).
- Rust : `pub` inutiles sur `external::START_WAIT`, `unreal::DISCOVERY_WAIT/Editor`, `git::base`, `changelist::dir`, `exchange::MAX_REMARKS`, `archive_purge::DAYS_MIN/MAX`, `files_list::MAX_FILES/MAX_DEPTH`, `search::MIN_QUERY_CHARS`, `skills::MIN_NEW_CONFIDENCE`, `chantier_watch::concerns_board`.

À juger : `questionPrompt` (`typedText`, `expectMet`, constantes de touches) et `grill.emptyDraft` ne sont exportés que pour les tests — testables via l'API publique.

Fonctions pures de `i18n/translate.ts` (`hashText`, `validTranslation`, `extractJson`) : bonnes candidates à de vrais tests plutôt qu'au retrait de l'export.

## Piste
Ajouter knip au projet (script `npm run knip`) pour que ça ne revienne pas.

## Fait
- Liste refaite sur le code actuel avec le service de langage TypeScript (références de chaque export, tests compris) : 122 exports TS (valeurs et types) utilisés seulement dans leur fichier, tous vivants. `export` retiré pour 119 d'entre eux. `scanStore.getScan` est désormais utilisé par `configStore.test.ts` (gardé) ; c'est `setScan` qui était en trop (retiré aussi de l'en-tête).
- `i18n/translate.ts` : `hashText`, `validTranslation`, `extractJson` restent exportés et ont maintenant leurs tests (`translate.test.ts`) ; les 5 autres fonctions/constantes ne sont plus exportées.
- `questionPrompt` (`typedText`, `expectMet`, touches) et `grill.emptyDraft` : laissés exportés pour leurs tests.
- Rust : `pub` retiré des 13 éléments listés.
- Vérifié : `tsc` sans erreur, `vitest` 332/332, `cargo check --all-targets` sans avertissement.
- Non fait : ajout de knip au projet (téléchargement du paquet refusé dans cette session).

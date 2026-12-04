# Suggestion « reprise sans cache »

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Nouvelle règle du moteur de suggestions (`RULE_COLD_RESUME`) : à l'ouverture (reprise) d'une conversation dont le cache a probablement expiré et dont le contexte dépasse le seuil du ticket 01, proposer un **hand off** au lieu de continuer (bandeau 💡 habituel, bouton d'action, Ignorer).
- Coupable dans les réglages *Suggestions*, comme les autres règles.
- Si le ticket 01 est fait, partager son seuil et sa fonction de décision.

## Vérifications

- Test Rust de la règle ; `cargo test`, `npm run build`, `npm run i18n:check`.

## Comments

Implémenté :

- **Source des données** : le `.jsonl`, lu une fois à la reprise côté Rust (`conversation::read_chunk` → `Meta`), plutôt que la ligne d'état (`ContextInfo`). Le `.jsonl` donne l'heure exacte de la dernière réponse principale (sous-agents exclus), la durée de vie réelle du cache (5 min ou 1 h, `cache_ttl_ms`) et le contexte en jetons, soit exactement ce que le ticket 01 utilise ; la ligne d'état n'a qu'un pourcentage, daté de son dernier *changement*, et ne connaît pas la durée de vie. La reprise elle-même est connue sans ambiguïté côté Rust : la commande `pty_resume` (`claude --resume`), quand aucun terminal ne tournait déjà pour la conversation et qu'il est affiché (pas les reviewers sans terminal). La lecture se fait dans un fil à part (`suggestions::note_resume`), puis les suggestions sont émises.
- **Règle** `RULE_COLD_RESUME` (`cold_resume`, suggestions.rs) : `Resume { at, reply_at, ttl_ms, tokens }` gardé en mémoire (`ResumeStore`, nouvelle entrée de `Inputs`). Suggestion si pause > durée de vie **et** contexte > `cache_alert_tokens` (seuil du ticket 01, même décision que `cacheWarningTokens` / `cache_expired_on_large`). Elle disparaît dès la réponse suivante (contexte relevé par la ligne d'état plus récent que la reprise : le prix est payé). « Ignorer » : `since` = dernière réponse, donc la suggestion ne revient pas à une nouvelle reprise (sortie de veille de l'onglet…) tant qu'il n'y a pas eu de nouvelle réponse. Tests : `cold_resume_decision`, `resume_reads_the_transcript_meta`, `cold_resume_suggests_hand_off_until_next_reply`.
- **Interface** : bandeau 💡 « Dernière réponse il y a 1 h : le cache a expiré, ton prochain message relira ~144 k jetons… » avec **Hand off** et **Ignorer** (`SUGGESTION_RULES`, juste après la règle `cache`). Coupable dans *Suggestions* ; le champ de seuil (sous « Cache expiré… ») est partagé et reste actif si l'une des deux règles l'est.
- **Pas de doublon** : la carte avant envoi (ticket 01) est inchangée et reste le dernier garde-fou. La règle « conversation ancienne » (bandeau à la première frappe, côté interface) se tait quand la reprise sans cache a déjà proposé le hand off pour la même pause (bandeau affiché, ou ignoré depuis la dernière réponse) : `coldResumeCovers` dans `src/cacheWarning.ts`, testée par Vitest.
- **devMock** : ouvrir « Refonte de la page d'accueil » (dernière réponse il y a 1 h, ~144 k jetons) montre le bandeau ; un message envoyé le fait disparaître.

Non vérifié : rendu réel dans `npm run dev` / l'app Tauri (pas de serveur lancé), ni le comportement de Claude Code sur la ligne d'état juste après `--resume` (on suppose, comme context.rs, qu'il n'envoie pas de pourcentage avant le premier appel à l'API ; s'il renvoyait la même valeur, `record` n'écrit rien de toute façon). « Relancer » (`pty_new_session` sur un fichier existant) n'est pas compté comme une reprise. Une conversation au-dessus du seuil « Contexte rempli » peut montrer les deux bandeaux (tous deux proposent un hand off, pour des raisons différentes).

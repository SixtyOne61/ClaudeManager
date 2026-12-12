# Petits bugs backend (cas limites)

Status: needs-triage
Catégorie: bug — Gravité: basse
Lignes supprimables: 0

## Constats
- **CONFIRMÉ** `commands_list.rs:508-509` : sans `cwd`, `enabled_plugins(claude_dir, Path::new(""))` lit le `.claude/settings*.json` du dossier courant **du processus de l'app**. Ne lire que le niveau utilisateur.
- **PLAUSIBLE** `scanner.rs:157-158` `is_temp` ne reconnaît que `\appdata\local\temp` (pas macOS `/private/var/folders/…/T/`, `/tmp`). Comparer à `std::env::temp_dir()`.
- **PLAUSIBLE** `attachments.rs:131` : `lines().map_while(Result::ok)` arrête toute la recherche à la première ligne UTF-8 invalide (search.rs / subagents.rs, eux, sautent la ligne).
- **PLAUSIBLE** `subagents.rs:141-142` : agent `async_launched` sans `.meta.json` jamais « fini » → l'interface relit `subagent_read` à chaque `conversation-changed`, et en ancien format relit tout le `.jsonl` principal.
- **PLAUSIBLE** `vcs/mod.rs:186-206` `VcsCache` : un échec passager de `p4 info` met `Kind::None` en cache pour toute la session → « rien à relire » jusqu'à « Redétecter ».
- **PLAUSIBLE** `vcs/changelist.rs:286-332` : hooks parallèles de sous-agents (même session_id) → deux changelists `[Claude]` créées, une orpheline.
- **CONFIRMÉ** `vcs/external.rs:4-5, 27` : les fichiers « avant » ne sont vidés que par `review_approve`, pas par `review_cancel` (commentaire « vidé à la clôture » faux).

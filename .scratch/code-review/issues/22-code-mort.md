# Code mort prouvé

Status: done
Catégorie: code-mort — Gravité: basse — CONFIRMÉ (grep)
Lignes supprimables: ~75

## Rust
- `lib.rs:1213-1252` : évènement `second-instance` émis, jamais écouté (`grep second-instance src/` vide) + `second_instance_args` + test. Garder seulement le retour au premier plan. (~25)
- `vcs::commands::vcs_conversation_changelist` (vcs/mod.rs:460, lib.rs:1414) + wrapper `api.vcsConversationChangelist` (api.ts:834) : jamais appelés. (~10)
- `actions.rs:331-333` : manifeste `<id>.archive.json` écrit mais jamais relu (seulement supprimé). Supprimer, ou implémenter la relecture promise. (~5)
- `worktrees::clean_config` : paramètre `absorbed` toujours `&HashSet::new()` ; la migration tourne à chaque `scan` → la déplacer dans `config::migrate`. (~3)
- `handoff::successor_of` (handoff.rs:166-170) : tests seulement, porte `allow(dead_code)`. (~5)
- `project_settings::set_language` : enveloppe d'`update_language` appelée une fois. (~5)
- `skills.rs:36-38` : `pub use conversation::cache_ttl_ms` jamais référencé. (~2)
- `review/check.rs:217` : variante Windows de `cmd` écrasée par la ligne 219. (~1)
- `review/agents.rs:758-760` : le test réécrit `ReviewerAgent::usable`. (~3)
- `vcs/unreal_diff.py:16, 40` : branches « rev vide » inatteignables. (~3)
- `review/mod.rs:197-200` : vecteur `prefs_paths` inutile. (~2)
- `pty.rs:532` : `#[allow(clippy::too_many_arguments)]` inutile (7 args). (~1)
- `commands_list.rs:58-110` : descriptions/indications des 51 commandes intégrées toujours remplacées par le catalogue i18n (`slashCommands.ts:35-45`) ; ne garder que les noms. (~50 lignes de texte raccourcies)
- `usage::build` (usage.rs:335) : tri refait côté TS. (~2)

## TypeScript / CSS
- `pty.ts` `anyTerminalRunning` : aucun appel. (~4)
- `questionPrompt.ts` : variante `{ done: true }` de `Step` jamais produite, branche `if ("done" in step)` morte. (~2)
- `suggestions.ts` `forgetLocal` = `dismissLocal` ; `queueRunner.ts` `editQueue` = `updateQueue`. (~8)
- `TerminalTabs.tsx:38` : `export type { TabGroup }` jamais importé d'ici. (~1)
- `styles.css:148` `.checkbox.small`, `:237` `.section-header.static` (+ `:not(.static)` l.109). (~3)
- `LanguageSettings.tsx:35` : `?? []` inutile.

## Réalisé
Tous les points traités, sauf écarts ci-dessous. `tsc` OK, `vitest` 326/326, `cargo test` 345 OK, aucun nouvel avertissement clippy.
- `pty.rs` `read_loop` : 8 arguments, pas 7 → le `allow(clippy::too_many_arguments)` est nécessaire, gardé.
- `skills.rs` : `cache_ttl_ms` est utilisé dans le module (et ses tests) → seul le `pub use` était en trop, devenu un `use` privé.
- `prefs_paths` : se trouvait dans `worktrees::clean_config` (pas `review/mod.rs`), supprimé avec le paramètre `absorbed` ; `clean_config` est maintenant appelé par `config::migrate` au chargement.
- Manifeste `.archive.json` : plus écrit ; sa suppression (restauration, corbeille) est gardée pour les archives des anciennes versions.
- Commandes intégrées : Rust n'envoie plus que les noms ; `slashArgumentHint` lit l'indication du catalogue même sans `argumentHint` reçu (catalogue fr/en vérifié complet pour les 51 noms).
- `usage::build` : tri supprimé, la liste n'a plus d'ordre garanti (l'interface classe par coût).

# Analyse : sauter les conversations qui ont déjà utilisé un skill

Status: resolved

## Pourquoi

Si la conversation a invoqué un skill ou une commande personnelle, la tâche est déjà outillée. L'analyse coûte alors un tour pour rien et risque de proposer un doublon. Ce cas se repère sans IA, dans le `.jsonl`.

## Ce qu'on veut

- Avant de taper la question (`src/skills.ts`, `analyse()`), le backend dit si l'analyse est utile pour cette conversation.
- Elle **ne l'est pas** si le `.jsonl` contient :
  - un appel à l'outil `Skill` (`Entry::Tool` avec `name == "Skill"`) ;
  - ou une commande `/…` tapée par l'utilisateur (`Entry::User { command: true }`) qui n'est pas une commande intégrée (voir `commands_list`, `Source::Builtin`).
- Dans ce cas, l'analyse est sautée sans bruit : le terminal est arrêté comme après une analyse normale, et rien n'est enregistré.
- Ce contrôle est commun avec celui du ticket 08 (coût) : une même commande, par exemple `skills_should_analyse(session_id, cwd) -> bool`.

## Vérifications

- Tests Rust sur un `.jsonl` d'exemple :
  - appel `Skill` → sautée ;
  - `/release` (personnelle) → sautée ;
  - `/model` (intégrée) → analysée ;
  - rien de tout ça → analysée.
- `cargo test`, `npm run build`.

## Comments

Fait : commande `skills_should_analyse(session_id, cwd)` (lib.rs), appelée par `analyse()` dans `src/skills.ts` avant la question ; `skills::used_skill` repère un appel `Skill` ou une commande `/…` absente de `commands_list::builtins()`. Limite : un gros `.jsonl` n'est lu que sur ses 4 derniers Mo (`read_chunk`), donc un skill utilisé tout au début peut échapper au contrôle (on analyse alors, comme avant). Tests : `skips_conversations_that_used_a_skill`, `should_analyse_reads_the_transcript`.

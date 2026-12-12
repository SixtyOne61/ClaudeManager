# Lecture d'un .jsonl ligne à ligne recopiée 8 fois côté Rust

Status: needs-triage
Catégorie: redondance — Gravité: moyenne — CONFIRMÉ
Lignes supprimables: ~75

## Constat
Même boucle `BufReader` + `read_until(b'\n')` (ligne incomplète ignorée, UTF-8 invalide sauté, comptage pos/ligne) dans : conversation.rs:357-375 (`read_from`) et 443-464 (`read_head`), messages.rs:208-233, sessions.rs:359-374, search.rs:331-341, usage.rs:57-67, subagents.rs:83-101, commands_list.rs:586-603. attachments.rs:129-131 fait la même chose différemment (bug, ticket 20).

Lié : nettoyage du message utilisateur écrit deux fois — `sessions.rs:281-297` `clean_prompt` et `conversation.rs:680-708` `user_entry` (mêmes règles `command-name`, `NOISE_SECTIONS`, `[Request interrupted`, `Caveat:`). Texte des blocs d'un message : `sessions.rs:199` `content_text` = `messages.rs:95` `user_text`, plus `search.rs:255` `text_blocks`, `subagents.rs:152` `user_text`.

## Piste
Itérateur `jsonl_lines(file, offset) -> (pos, line_no, &str)` ; une fonction qui classe un message utilisateur ; un seul extracteur de texte de blocs.

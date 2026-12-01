# Contrat de review : vocabulaire unique en ASCII

Status: resolved

## Pourquoi

Le contrat JSON du reviewer (`CONTRACT`, `src-tauri/src/review/exchange.rs`) mélange deux langues : `approved` / `changes_requested` d'un côté, `bloquant` / `suggestion` / `détail` et `résolu` / `maintenu` de l'autre. La lecture de la résolution repose sur `starts_with("rés") || starts_with("res")`, qui est fragile (accents, variantes).

## Ce qu'on veut

- **Contrat demandé au reviewer :**
  - `severity` : `blocking` | `suggestion` | `nit` ;
  - `threads[].status` : `resolved` | `kept`.
- **Lecture tolérante :** l'ancien vocabulaire (`bloquant`, `détail`, `résolu`, `maintenu`) reste accepté, pour les reviews en cours et les modèles qui se tromperaient. Tout est ramené à des enums Rust (`Severity`, `ThreadVerdict`) au lieu de chaînes libres. Une valeur inconnue donne `suggestion` ou `kept`.
- **Stockage :** `Thread.severity` stocke l'enum. Les anciens fichiers `reviews/*.json` qui contiennent les chaînes françaises restent lisibles.
- **Affichage :** il reste traduit par le catalogue (`src/i18n/fr/review.ts`) : « bloquant », « suggestion », « détail ».
- **Spec :** mettre à jour le contrat dans `.scratch/review/spec.md` (« Boucle automatique », point 3).

## Vérifications

- Tests de `parse_verdict` et `apply_verdict` : nouveau vocabulaire, ancien vocabulaire, valeur inconnue.
- Ancien `reviews/*.json` toujours lisible.
- `cargo test`, `npm run build`, `npm run i18n:check`.

# Commandes shell : guillemets mal protégés, injection par nom de fichier

Status: needs-triage
Catégorie: bug — Gravité: basse — CONFIRMÉ (check.rs), PLAUSIBLE (autres)
Lignes supprimables: 0

## Constat
- `review/check.rs:48-64` lance `cmd /C <commande>` alors que `vcs/external.rs:110-126` utilise `cmd /S /C "<commande>"` précisément pour garder les guillemets. `"C:\Program Files\nodejs\npm.cmd" run "check"` est mal découpé.
- `config.rs:116` `expand` (diff externe, appelé par external.rs:43-44) : chemins entourés de guillemets doubles seulement → sous `sh -c`, `$(…)` évalué ; sous `cmd`, `%VAR%` remplacé. Un fichier du dépôt nommé `$(cmd).uasset` exécute `cmd`.
- `run.rs:105` affirme « les arguments ne contiennent jamais de `;` » ; `open_window` passe `-d cwd` à `wt.exe` : un dossier avec `;` casse la commande.

## Piste
Une seule fonction `shell()` (ticket 28) ; quoting POSIX en simples (existe déjà dans actions.rs) ; échapper `%` sous Windows ; échapper `;` pour wt.

# Lister les reviewers spécialisés

Status: ready-for-agent
Blocked by: none

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Un module Rust `src-tauri/src/review/agents.rs` qui trouve les reviewers possibles d'un dossier de conversation :
  - `~/.claude/agents/*.md` (`$CLAUDE_CONFIG_DIR/agents` s'il est défini, comme `commands_list.rs`) ;
  - `.claude/agents/*.md` de chaque dossier de `commands_list::project_dirs(cwd)` (du dossier jusqu'à la racine du dépôt). Le plus proche du dossier gagne en cas de doublon dans le projet.
- Pour chaque agent : nom (`name:` de l'en-tête, à défaut le nom du fichier), description, modèle (`model:`, absent → `None`), emplacement (projet / personnel), chemin du fichier, et l'erreur de lecture le cas échéant (fichier illisible, en-tête absent ou invalide).
- Un agent du projet masque l'agent personnel de même nom : ce dernier est marqué `masked`.
- Pas d'agents intégrés ni de plugins.
- Une commande Tauri `list_reviewer_agents(cwd)` et le type correspondant dans `src/api.ts`.
- Lecture seule ; lecture tolérante (un fichier en erreur n'empêche pas les autres).

## Vérifications

- Tests Rust : en-tête complet, sans `name:` (nom du fichier), sans `model:`, en-tête invalide, fichier non `.md` ignoré, doublon projet / personnel (masqué), doublon entre deux niveaux du projet (le plus proche gagne), dossier absent, `CLAUDE_CONFIG_DIR`.

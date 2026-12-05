# Autocomplétion `@fichier` dans la zone de saisie

Status: resolved

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Vérifier d'abord qu'elle n'existe pas déjà (`ConversationInput`, `SlashMenu`, `attachments.ts`). Si elle existe, compléter ce qui manque et le dire.
- Taper `@` dans la zone de saisie ouvre un menu (même composant visuel que `SlashMenu`) listant les fichiers du dossier de la conversation, filtrés en flou au fil de la frappe.
- Liste fournie par le backend : parcours du dossier en respectant `.gitignore` (crate `ignore`), limité (ex. 20 000 fichiers, profondeur raisonnable), mis en cache par dossier quelques secondes.
- Choix → insère `@chemin/relatif` (syntaxe comprise par Claude Code).

## Vérifications

- Test Rust du parcours (gitignore respecté). `cargo test`, `npm run build`, `npm run i18n:check`, `devMock.ts`.

## Comments

- **Existant** : rien de tel avant ce ticket. `ConversationInput` (dans `ConversationView.tsx`) n'avait que le menu `/…` (`SlashMenu`) ; `attachments.ts` ne gère que les pièces jointes (`@"chemin absolu"`) et leur affichage.
- **Fait** : `src-tauri/src/files_list.rs` (crate `ignore` ajoutée, 0.4) : parcours du dossier qui respecte `.gitignore` (racine et sous-dossiers, aussi hors dépôt git), `.ignore` et les exclusions git, garde les fichiers cachés sauf `.git`, limité à 20 000 fichiers et 24 niveaux, chemins relatifs en `/` triés ; cache par dossier de 5 s. Commande `list_files { cwd }`. Côté interface : `src/fileMentions.ts` (repérage de `@…` avant le curseur, insertion `@chemin ` ou `@"chemin"` s'il contient un blanc, classement par `rankCommands` de `palette.ts` sur le nom puis le chemin) et `src/components/FileMenu.tsx` (mêmes classes que `SlashMenu`, ↑ ↓ Tab Entrée Échap, souris, 50 résultats affichés, mention « liste limitée » si la limite est atteinte). Textes `slash.files.*` (FR / EN). Faux backend : `list_files` renvoie une liste fictive.
- **Vérifié** : `cargo test` (3 tests de `files_list`, dont `.gitignore` respecté ; 273 ok au total), `npx vitest run` (158 ok, dont 7 de `fileMentions`), `npm run build`, `npm run i18n:check` ; dans le navigateur (serveur de dev déjà lancé, faux backend) : `@comp` filtre, ↓ + Entrée insère `@src/components/Header.tsx `, Tab insère `@"src/pages/Mentions légales.tsx" `, « Aucun fichier ne correspond », Échap ferme, aucune erreur console.
- **Non vérifié** : dans l'app Tauri sur un vrai dossier (temps de parcours d'un gros dépôt), et que Claude Code lit bien la mention envoyée par la zone de saisie.

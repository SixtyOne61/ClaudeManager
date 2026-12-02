# Réglage du projet : outils de diff externes

Status: done

## Pourquoi

Voir [spec](../spec.md), « Réglage : outils de diff externes ». L'app reste générique : c'est le projet qui dit quelle commande ouvre le diff graphique de quel type de fichier.

## Ce qu'on veut

- `ProjectPrefs` (`src-tauri/src/config.rs`) gagne `external_diff_tools: Vec<ExternalDiffTool>` (`{ pattern, command }`), `#[serde(default, skip_serializing_if = "Vec::is_empty")]`. Champ nouveau avec valeur par défaut : pas de migration, mais noter la version dans l'historique de `CONFIG_VERSION` si la convention l'exige.
- Fonction pure `tool_for(tools, rel_path) -> Option<&ExternalDiffTool>` : premier motif glob qui correspond au chemin relatif (séparateurs `/`), insensible à la casse sous Windows.
- Fonction pure `expand(command, old, new) -> String` : remplace `{old}` et `{new}` par les chemins entre guillemets doubles.
- Interface : dans les réglages du projet, à côté du gestionnaire de versions forcé, une liste éditable motif → commande (ajouter, supprimer, réordonner n'est pas nécessaire en v1). Textes dans `src/i18n/fr/…`, avec un exemple Unreal en aide.

## Vérifications

- Tests Rust : correspondance de motifs (`*.uasset`, `Content/**/*.uasset`, casse), premier motif gagnant, expansion avec chemins contenant espaces et `#`.
- `cargo test`, `npm run build`, `npm run i18n:check`.

## Comments

- Fait. `config.rs` : `ExternalDiffTool { pattern, command }` (camelCase), `ProjectPrefs::external_diff_tools` (`externalDiffTools`, omis si vide), `tool_for` et `expand` publiques, glob maison (`*`, `?`, `**` ; motif sans `/` = nom du fichier seul ; `\` accepté dans le chemin ; casse ignorée sous Windows). Pas de changement de `CONFIG_VERSION` (note ajoutée à l'entrée 7 de l'historique). 4 tests ajoutés.
- Interface : onglet Review des réglages, section projet, sous le gestionnaire de versions (`ReviewSettings.tsx`, setter `setProjectExternalDiffTools` dans `modules/review/settings.ts`) ; textes `review.settings.diffTool*` dans `src/i18n/fr/review.ts`, avec l'exemple Unreal. Enregistré à la perte du focus, lignes vides écartées.
- `tool_for`/`expand` donnent un avertissement « never used » tant que le ticket 03 ne les appelle pas.

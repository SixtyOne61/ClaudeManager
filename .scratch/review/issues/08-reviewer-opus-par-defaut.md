# Reviewer : Opus 5.5 par défaut

Status: resolved

## Pourquoi

Quand aucun modèle n'est choisi, le reviewer prend le modèle par défaut de Claude Code (`ReviewSettings::model_for` renvoie `None`, et aucun `--model` n'est passé). C'est souvent le même modèle que l'auteur, donc avec les mêmes angles morts. La spec dit d'ailleurs « par défaut, celui de l'auteur », ce qui ne correspond pas au code.

Décision : sans réglage, le reviewer tourne en **Opus 5.5** (`claude-opus-5-5`).

## Ce qu'on veut

- **Modèle par défaut :** une constante `DEFAULT_REVIEWER_MODEL = "claude-opus-5-5"` dans `src-tauri/src/review/mod.rs`. `model_for` la renvoie quand ni le projet ni le réglage global ne précisent de modèle. `reviewer_args` passe donc toujours `--model`.
- **Priorité :** la surcharge par projet et le réglage global restent prioritaires, comme aujourd'hui.
- **Onglet Review (`ReviewSettings.tsx`) :** le champ modèle affiche ce défaut quand il est vide, et « Rétablir le défaut » y revient. Textes dans le catalogue `src/i18n/fr/review.ts`.
- **Spec :** mettre à jour `.scratch/review/spec.md`, « Module Review : réglages » : « le modèle du reviewer (Opus 5.5 par défaut) ».

## Comments

- Écart voulu avec la constante du ticket : le code utilise l'alias `opus` (`DEFAULT_REVIEWER_MODEL = "opus"`) et non `claude-opus-5-5`. Claude Code résout l'alias vers le dernier Opus de l'abonnement, sans avoir à changer la constante à chaque sortie d'un modèle. La spec dit aussi `opus`. Le comportement reste « Opus par défaut ».

## Vérifications

- Test `pitch_and_model_per_project` adapté : sans réglage → `claude-opus-5-5`.
- `cargo test`, `npm run build`, `npm run i18n:check`.

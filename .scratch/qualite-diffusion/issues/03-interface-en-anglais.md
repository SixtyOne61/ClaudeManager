# Interface en anglais

Status: ready-for-agent

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Regarder d'abord comment `src/i18n/index.ts`, `translate.ts` et l'onglet *Langue* (`LanguageSettings.tsx`, `languages.rs`) gèrent les langues aujourd'hui, et s'y conformer.
- Ajouter `src/i18n/en/` avec toutes les clés de `fr/`, `npm run i18n:check` vérifie aussi l'anglais.
- Langue choisie dans *Langue* ; par défaut la langue du système si elle est anglaise, sinon le français.
- README : paragraphe court en anglais en tête.

## Vérifications

- `npm run i18n:check`, `npm run build`, parcours dans `npm run dev` en anglais.

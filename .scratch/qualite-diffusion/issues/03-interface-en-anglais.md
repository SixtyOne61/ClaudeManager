# Interface en anglais

Status: done

Spec : [../spec.md](../spec.md)

## Ce qu'on veut

- Regarder d'abord comment `src/i18n/index.ts`, `translate.ts` et l'onglet *Langue* (`LanguageSettings.tsx`, `languages.rs`) gèrent les langues aujourd'hui, et s'y conformer.
- Ajouter `src/i18n/en/` avec toutes les clés de `fr/`, `npm run i18n:check` vérifie aussi l'anglais.
- Langue choisie dans *Langue* ; par défaut la langue du système si elle est anglaise, sinon le français.
- README : paragraphe court en anglais en tête.

## Vérifications

- `npm run i18n:check`, `npm run build`, parcours dans `npm run dev` en anglais.

## Comments

- Fait : `63727e8` (branche `claude/i18n-anglais-63ae5a`, pas encore fusionnée).
  - L'anglais est une **langue intégrée** (`BUILT_IN` dans `src/i18n/index.ts`, catalogue `src/i18n/en/`, mêmes fichiers que `fr/`) : il s'affiche sans passer par la traduction par Claude (`translate.ts` ne le traduit ni ne le complète, `pendingCount` vaut 0). Une ancienne traduction `languages/en.json` faite par Claude est ignorée et masquée dans l'onglet *Langue*, qui liste Français et English comme langues intégrées.
  - Langue par défaut (`resolveLanguage`) : `config.language` absent → langue de la webview (`navigator.languages[0]`, qui suit le système) si elle est anglaise, sinon le français. Changement de sens : choisir le français enregistre désormais `"fr"` au lieu de `null`, et un `null` existant (français jamais choisi explicitement) suit le système.
  - `npm run i18n:check` vérifie aussi pour l'anglais : mêmes fichiers, mêmes clés (dans le même fichier), mêmes variables que le français. TypeScript signale aussi une clé manquante (`EN: Record<MessageKey, string>`). Tests Vitest dans `src/__tests__/i18n.test.ts`.
  - Exemple du champ « Autre langue… » passé de « anglais » à « espagnol » en français.
  - Vérifié : `npm run i18n:check` (1008 clés), `npm run build`, `npm test` (77 tests) ; parcours dans `npm run dev` (maquette) : choix d'English dans l'onglet *Langue*, bascule immédiate de toute l'interface, dates en anglais. La maquette ne garde pas la config après rechargement (normal) ; le défaut « langue du système » n'est couvert que par les tests (webview de test en français).
  - Ticket 01 : aucune chaîne française en dur repérée dans `ConversationFooter.tsx` (tout passe par `t()`) ; `permissionMode.ts` et `models.ts` n'existent pas encore sur cette branche, à vérifier quand ils seront extraits.
  - Correction au passage : `LanguageSettings` tolère une liste de langues `null` (la maquette plantait sur l'onglet *Langue*).
  - Choix de traduction à relire éventuellement : « session » rendu par « conversation » partout (glossaire), y compris dans les descriptions des commandes `/…` intégrées ; rôles de hub « Coordinator / Executor / Peer » ; « À lancer » → « Up next ».

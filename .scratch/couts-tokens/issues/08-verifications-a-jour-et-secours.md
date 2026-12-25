# Vérifications tenues à jour, et secours par Claude

Status: ready-for-agent
Blocked by: 07

Spec : [../spec.md](../spec.md), section « Vérifications lancées par l'app »

## Ce qu'on veut

- **Nouvelle détection** quand un fichier lu par le ticket 07 change (`package.json`, `Cargo.toml`…), ou quand Claude lance une vérification absente de la liste dans plusieurs conversations.
- **Écarts proposés, jamais appliqués seuls** : un bandeau montre ce qui est nouveau, modifié ou disparu. Une commande ajoutée ou changée n'est lancée qu'après validation.
- **Script modifié** : le texte d'un script npm validé est retenu. S'il change dans `package.json`, la vérification est suspendue jusqu'à une nouvelle validation, même si la commande tapée est la même.
- **Commande disparue ou impossible à lancer** : suspendue et signalée une seule fois, avec le remplacement probable s'il y en a un.
- **Refus retenu** : un écart refusé n'est pas reproposé tant qu'il ne change pas.
- **Secours « Demander à Claude »** : si rien n'est détecté, et dans les réglages du projet, un bouton ouvre une conversation qui cherche les commandes de vérification. Lancée seulement au clic, après avoir dit qu'elle consomme des jetons. Elle termine par un bloc JSON délimité (commande, dossier, motifs) que l'app lit dans le `.jsonl`, comme le résumé de passation (`handoff.rs`). Le résultat passe par la même validation que la détection ; réponse illisible → message clair et saisie à la main.

## Vérifications

- Tests Rust : écarts (nouveau, modifié, disparu), script modifié suspendu, refus retenu, lecture du bloc JSON (valide, absent, incomplet).
- `cargo test`, `npm test`, `npm run build`, `npm run i18n:check`, `devMock.ts` avec un écart.
- À la main : renommer un script dans `package.json`, l'app propose la mise à jour et ne lance rien d'autre entre-temps.

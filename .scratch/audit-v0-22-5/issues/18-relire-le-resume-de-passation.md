# Hand off : relire le résumé avant de créer la suite

Status: ready-for-agent
Blocked by: 04

Spec : [../spec.md](../spec.md)

Catégorie : amélioration de l'existant.

Après le ticket 04, qui corrige l'annulation : les deux touchent `requestSummary`.

## Constat

Dès que le résumé est écrit, la suite est créée et la parente archivée (`src/App.tsx`, après `requestSummary`). Un résumé incomplet ou faux part tel quel.

## Proposition

- Le résumé s'affiche, modifiable, avec « Créer la suite » et « Annuler ». Annuler ne crée et n'archive rien.
- Le texte ajouté par l'app (présentation, membres du hub) n'est pas modifiable, mais il est visible.

## Décision

Un réglage, **désactivé par défaut** : le hand off reste en un clic (30 décembre 2026).

## Vérifications

- Réglage désactivé : comportement inchangé.
- Activé : annuler ne crée ni n'archive rien ; le texte modifié est celui envoyé à la suite.
- Hand off d'une conversation de la file du Chantier : jamais arrêté sur cette étape.
- Textes en français et en anglais (`npm run i18n:check`).

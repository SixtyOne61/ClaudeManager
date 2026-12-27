# Feuille de route

Arrêtée le 26 décembre 2026, modifiée le 27 décembre 2026 (tâches planifiées, correction automatique). Vocabulaire : [GLOSSARY.md](../GLOSSARY.md).

## Direction

Claude Manager sert d'abord son auteur, puis son équipe, puis le public. Il **creuse l'écart** là où Claude Desktop ne va pas, et ne rattrape que les manques réellement rencontrés. Ce qui coûte le plus de temps : relire le travail des agents (volume, et comprendre leurs choix), puis les surveiller.

Trois principes ne se négocient pas : le vrai Claude Code dans un terminal intégré (ADR 0001), jamais de réponse à une permission à la place de l'utilisateur (ADR 0008), tout reste local.

## Ordre

1. **Petits manques** : écran Skills et conversations hors projet. [Spec](../.scratch/petits-manques/spec.md)
2. **Changements** : voir à tout moment ce qu'une conversation a modifié, sans review. [Spec](../.scratch/changements/spec.md), tickets 01 à 06.
3. **Relecture guidée** : lire moins, et comprendre pourquoi. Même spec, tickets 07 à 10.
4. **Tâches planifiées** : confier à Claude un entretien ou une synthèse qui revient, et lire son compte rendu. [Spec](../.scratch/taches-planifiees/spec.md), [ADR 0016](adr/0016-taches-planifiees-sans-clic.md)
5. **Correction automatique bornée** : quand une vérification échoue, l'app renvoie les erreurs à Claude, un nombre limité de fois. [Spec](../.scratch/correction-automatique/spec.md)
6. **Téléphone, première partie** : suivre et débloquer. [Spec](../.scratch/telephone/spec.md), tickets 01 à 10.
7. **Téléphone, seconde partie** : lancer du travail, tickets 11 à 14.
8. **Signature des binaires** ([ticket](../.scratch/qualite-diffusion/issues/04-signature-des-binaires.md)). Elle remonte si les collègues qui ont testé l'app citent l'avertissement de Windows comme un frein.

## Écarté

- **Vue « À traiter » et boîte de relecture** : les pastilles et les notifications suffisent.
- **Limites d'utilisation** (prévision, file à heure fixe, conseil de modèle).
- **Partage de réglages dans l'équipe**.
- **Fonctions de Claude Desktop** : aperçu web, suivi des PR et de la CI, sessions SSH, WSL ou cloud, pilotage du bureau.

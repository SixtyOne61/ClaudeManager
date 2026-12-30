# Audit de la v0.22.5

Origine : audit du 30 décembre 2026 sur quatre aspects : bugs, sanity du code, UX, fonctions existantes.

## Méthode et limites

- `tsc`, `i18n:check` et `knip` : aucun problème. 666 tests d'interface et 539 tests Rust réussis (18 ignorés). `clippy` : 41 avertissements.
- L'app n'a pas été lancée : **les bugs viennent de la lecture du code, aucun n'a été reproduit**.
- Pas relus en détail : module Review, Changements, Perforce, recherche globale, écrans de réglages.
- Les numéros de ligne sont ceux de la v0.22.5.

## Ordre conseillé

1. 01, puis 02 et 03 : corrections courtes, gros enjeu.
2. 07, 08 et 09.
3. 13 et 14, les plus visibles au quotidien.
4. Le reste, sauf le 17 (écarté).

## Tickets

Le statut de chaque ticket est dans son fichier.

| Ticket | Sujet | Aspect |
| --- | --- | --- |
| [01](issues/01-permission-effacee-puis-validee.md) | Une permission en attente disparaît, puis un message peut la valider | Bug |
| [02](issues/02-file-du-chantier-perdue.md) | La file du Chantier est écrasée si sa lecture échoue | Bug |
| [03](issues/03-config-illisible-sans-avertissement.md) | Configuration repartie de zéro sans avertissement ni copie garantie | Bug |
| [04](issues/04-echap-pendant-un-hand-off.md) | Échap dans le terminal pendant un hand off compte comme une fin de tour | Bug |
| [05](issues/05-fin-de-l-ancien-terminal.md) | La fin de l'ancien terminal peut être attribuée au nouveau | Bug |
| [06](issues/06-limite-en-retard-dans-la-file.md) | Un événement « limite atteinte » en retard remet la file en attente | Bug |
| [07](issues/07-journal-de-plantage.md) | Journal de plantage et paniques Rust | Sanity |
| [08](issues/08-error-boundary.md) | Une erreur d'affichage vide toute la fenêtre | Sanity |
| [09](issues/09-ci-a-chaque-push.md) | CI à chaque push, avec les tests Rust | Sanity |
| [10](issues/10-delai-maximal-git-et-p4.md) | Délai maximal pour les commandes git et p4 | Sanity |
| [11](issues/11-decouper-app-tsx.md) | Découper App.tsx | Sanity |
| [12](issues/12-clippy-et-cargo-toml.md) | Avertissements clippy et métadonnées Cargo | Sanity |
| [13](issues/13-garder-les-brouillons.md) | Garder les brouillons | UX |
| [14](issues/14-rouvrir-les-onglets.md) | Rouvrir les onglets au démarrage | UX |
| [15](issues/15-raccourcis-d-onglets.md) | Raccourcis clavier pour les onglets | UX |
| [16](issues/16-taille-du-texte-du-terminal.md) | Taille du texte du terminal réglable | UX |
| [17](issues/17-delai-d-attente-taches-planifiees.md) | Tâches planifiées : ne pas tout bloquer sur une question | Fonction existante |
| [18](issues/18-relire-le-resume-de-passation.md) | Hand off : relire le résumé avant de créer la suite | Fonction existante |

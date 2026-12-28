# Case « Lu » dans la review

Status: ready-for-agent
Blocked by: 05

Spec : [../spec.md](../spec.md), « Ordre, repli et "Lu" »

## Ce qu'on veut

- Case **Lu** sur chaque fichier de la review, qui le replie. Elle reste cochée après la fermeture de la fenêtre.
- Diff changé depuis : case décochée, avec « Modifié depuis ta lecture ». « Blancs ignorés » et « fichier entier » ne décochent rien.
- « 3 lus sur 8 » dans l'en-tête, touche **L** pour marquer le fichier affiché et passer au suivant.
- Un fichier lu qui porte un fil ouvert se replie quand même : c'est le choix de l'utilisateur, et la liste des remarques y mène toujours.
- Marques séparées de celles des Changements, supprimées avec la review. Une nouvelle review repart de zéro.
- **Approuver** ne dépend pas de la case.

## Pistes

- Cœur : `changes_read.rs` (empreinte et marques), qui écrit aujourd'hui dans le dossier des photos de tour. Le rendre utilisable avec un autre fichier. Le dossier de travail de la review (`state::work_dir`) convient : il est vidé au lancement, à l'annulation et à l'approbation.
- Interface : `ChangesScreen` contient l'enregistrement des choix (l'un après l'autre, retour en arrière sur échec). L'extraire pour les deux fenêtres plutôt que le recopier.
- « Modifié depuis l'approbation du reviewer » existe déjà sur un fichier : les deux étiquettes peuvent se suivre, elles ne disent pas la même chose.
- Changer de changelist cible en Perforce : l'empreinte du diff suffit à décocher ce qui diffère.

## Vérifications

- Tests Rust : lu puis modifié, lu puis inchangé, options d'affichage, nouvelle review, marques des Changements intactes.
- Tests des Changements toujours verts après l'extraction.
- GLOSSARY.md : la *Review* a aussi ses fichiers **lus** et repliés d'office. README : signaler que ces repères existent dans la review.
- À la main : relire une vraie review de bout en bout, avec les six tickets.

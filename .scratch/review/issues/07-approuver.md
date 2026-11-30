# Approuver : push ou submit, et clôture de la review

Status: ready-for-agent
Blocked by: 01, 05, 06

## Ce qu'on veut

Le bouton Approuver pousse ou soumet par le logiciel, puis clôt la review (spec, « Approuver »).

## Comportement attendu

- **Grisé** tant que l'auteur travaille. Avertissement « N fils non résolus » s'il en reste.
- **Approbation** : appel de `vcs_approve` avec le message ou la description modifiés.
- **Erreur** : sortie brute affichée, la review reste ouverte, et le bouton « Demander à l'auteur » envoie l'erreur à l'auteur.
- **Succès** : la review est clôturée, la conversation du reviewer archivée et, en p4, la changelist de conversation oubliée.
- **Sans gestion de versions** : Approuver clôt simplement la review.

## Vérifications

- Test manuel en git (avec et sans branche distante) et en p4 (submit qui réussit, puis trigger qui refuse).

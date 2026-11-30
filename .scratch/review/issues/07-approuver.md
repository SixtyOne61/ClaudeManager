# Approuver : push ou submit, et clôture de la review

Status: resolved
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

## Comments

Fait :
- **Backend** : `review_approve` appelle `vcs::approve`. Il y a toujours un commit et un push git, ou un submit p4, jamais de force. En cas de succès, la review passe à « approuvée » et la changelist de conversation est oubliée. `review_push_error_prompt` prépare le message d'erreur destiné à l'auteur (1 test).
- **Interface** : `ApproveBar.tsx`, en bas de la fenêtre de diff.
  - Le bouton est grisé pendant la boucle, pendant que l'auteur travaille, ou s'il reste des messages dans sa file d'attente.
  - S'il reste des fils non résolus, un avertissement s'affiche et un second clic est demandé (« Approuver quand même »).
  - En cas d'erreur : la sortie brute est affichée, avec « Demander à l'auteur » (le message passe par sa file ; la réponse se lit dans sa conversation).
  - En cas de succès : un écran « approuvée » montre la sortie des commandes, avec un bouton pour fermer la fenêtre.
- **Fenêtre principale** : à l'évènement `review-approved`, le terminal du reviewer est arrêté, son onglet fermé et sa conversation archivée.
- **Correction annexe** : les hooks du module Review dans `App.tsx` sont placés avant le `return` anticipé du chargement, pour respecter les règles des hooks de React.
- **Test manuel** git et p4 : à faire avec l'essai de bout en bout.

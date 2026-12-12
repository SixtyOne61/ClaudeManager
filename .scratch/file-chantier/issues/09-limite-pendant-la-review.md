# Reprise après la limite pendant la review

Status: ready-for-agent
Blocked by: 08, 05

Spec : [../spec.md](../spec.md), sections « Review avant le commit » et « Limite d'utilisation »

## Ce qu'on veut

- Le reviewer ou l'auteur s'arrête sur `rate_limit` pendant une review de file :
  - option « Reprendre après la limite d'utilisation » active → **Attente de la limite**, même calcul d'heure que pour un ticket (remise à zéro + 1 min, sinon nouvel essai toutes les 15 min) ;
  - inactive → **En pause** (« limite d'utilisation atteinte »).
- À l'heure dite, relancer **seulement la conversation arrêtée** (fermer d'abord le menu de la limite s'il est ouvert ; menu non reconnu → pause, rien n'est tapé) :
  - reviewer → lui renvoyer la demande de relecture en cours (même passage, même cible) ;
  - auteur → taper le message fixe de reprise ; la boucle attend sa réponse comme d'habitude.
- Encore limité → nouvelle attente. L'ordinateur reste éveillé pendant l'attente, comme pour un ticket.

## Vérifications

- Tests du runner : limite chez le reviewer puis chez l'auteur, option active et inactive, menu non reconnu.
- À la main si possible (limite difficile à provoquer) : au moins la relance simulée de la demande de relecture.

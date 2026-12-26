# Bouton Pourquoi ?

Status: ready-for-agent
Blocked by: 06, 09

Spec : [../spec.md](../spec.md), « Relecture guidée »

## Ce qu'on veut

- Bouton **Pourquoi ?** sur un bloc : crée un fil et envoie une question toute faite avec le fichier et les lignes, en demandant d'expliquer le choix sans modifier de fichier.
- La réponse s'affiche dans le fil, où l'on peut continuer.
- L'infobulle dit que la question consomme des jetons.
- Un second clic sur le même bloc rouvre le fil existant.

## Vérifications

- Tests : texte envoyé (fr, en), fil existant rouvert.
- À la main : la réponse arrive sans modification de fichier.

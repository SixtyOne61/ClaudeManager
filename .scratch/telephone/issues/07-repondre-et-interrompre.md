# Répondre et interrompre, par la fenêtre du PC

Status: ready-for-agent
Blocked by: 06

Spec : [../spec.md](../spec.md), sections « Architecture » et « Répondre et débloquer »

## Ce qu'on veut

- Relais entre le serveur et la fenêtre : action transmise, réponse ou erreur rendue au téléphone, délai maximal. Les tickets suivants s'appuient dessus.
- Zone de saisie : envoyer un message par le même chemin qu'au PC (`sendMessage` et ses garde-fous), menus `/` et `@`.
- Envoi refusé par la fenêtre tant que l'état est *permission* ou *question*, **que la boîte soit reconnue ou non** : `guardPermission` laisse passer une boîte non reconnue, et l'Entrée validerait l'option sous le curseur.
- Caractères de contrôle retirés du texte (Échap surtout) : `ESC[201~` fermerait le collage, et la suite serait tapée comme des touches.
- Bouton **Arrêter** pendant un tour.
- Conversation fermée ou en veille : son onglet s'ouvre en arrière-plan, sans changer celui affiché au PC. « Ouverte ailleurs » : même avertissement qu'au PC.
- `/pair-review` refusé, avec renvoi au PC.
- Un envoi répété après une coupure réseau n'est pas tapé deux fois.

## Vérifications

- Tests : envoi pendant une boîte non reconnue, texte contenant `ESC[201~`.
- Tests du relais : fenêtre absente, réponse tardive, envoi en double.
- Écrire depuis le PC et le téléphone à la suite : deux messages entiers, dans l'ordre.

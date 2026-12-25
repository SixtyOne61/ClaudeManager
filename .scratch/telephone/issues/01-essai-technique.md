# Essai technique : Tailscale, notification et fenêtre réduite

Status: ready-for-human
Blocked by: none

Spec : [../spec.md](../spec.md), section « Étapes »

## Ce qu'on veut

Un prototype jetable, sur une branche à part, qui répond à trois questions avant de construire. Il faut le téléphone Android de l'utilisateur.

- **Réseau** : une page servie sur `127.0.0.1` s'ouvre en HTTPS par Tailscale, téléphone en 4G, et reçoit des messages en direct.
- **Notification** : la page installée sur l'écran d'accueil reçoit une notification envoyée par le PC, webapp fermée et écran éteint.
- **Fenêtre réduite** : une permission est lue puis validée depuis le téléphone, dans quatre cas : fenêtre visible, fenêtre réduite, session verrouillée, et réduite depuis plus de 10 minutes. Mesurer le délai entre l'appui et la réponse.

Le prototype sait valider une permission, il est donc protégé même s'il est jetable :

- secret aléatoire d'au moins 128 bits, généré à chaque lancement et exigé partout ; hôte et origine vérifiés ;
- lien `tailscale serve` en avant-plan, jamais `--bg` (il survivrait à un redémarrage), retiré à la fin ;
- conversation de test dans un dossier sans valeur.

## Vérifications

- Résultat de chaque cas noté sous `## Comments`, avec les délais.
- Requête sans le secret, ou d'une autre origine : refusée.
- `tailscale serve status` ne montre plus aucun lien de l'essai une fois terminé.
- Deux sous-agents qui demandent une permission en même temps : noter ce que disent le hook et l'écran (utile au ticket 08).
- Bibliothèques retenues (serveur, notifications) et leur effet sur la taille de l'app.
- Conclusion : garder la logique dans la fenêtre, ou déplacer d'abord la lecture des permissions dans le cœur Rust (dans ce cas, ajouter un ticket et adapter l'ADR 0014).

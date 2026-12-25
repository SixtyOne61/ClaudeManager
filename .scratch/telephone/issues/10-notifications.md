# Notifications sur le téléphone

Status: ready-for-agent
Blocked by: 07

Spec : [../spec.md](../spec.md), section « Notifications »

## Ce qu'on veut

- Interrupteur **Notifications** sur le téléphone, qui demande l'autorisation. Sur iPhone, expliquer qu'il faut d'abord ajouter la webapp à l'écran d'accueil.
- Envoi quand une conversation passe *à toi* ou *action requise*, avec les mêmes exclusions que `notificationFor`. L'arrêt, la fin ou la mise en pause de la file de tickets préviennent aussi.
- Seulement si la session est verrouillée ou sans activité depuis 2 minutes, et si la conversation n'est pas affichée sur ce téléphone. L'utilisateur quitte le PC alors qu'une conversation attend déjà : elle est notifiée à ce moment-là, une seule fois.
- Contenu chiffré, limité au nom et à l'état. Un appui ouvre la conversation.
- L'adresse d'abonnement vient du téléphone : HTTPS vers les services de notification connus seulement, sans suivre de redirection.
- Téléphone révoqué ou abonnement expiré : plus aucun envoi.

## Vérifications

- Tests de la décision d'envoi : présent, absent, conversation affichée, tour tapé par l'app.
- Tests : adresse d'abonnement vers un hôte inconnu ou local → refusée ; abonnement supprimé à la révocation.
- À la main sur Android : webapp fermée, écran éteint, en 4G.

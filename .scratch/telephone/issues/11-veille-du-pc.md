# Garder le PC éveillé

Status: ready-for-agent
Blocked by: 02

Spec : [../spec.md](../spec.md), section « Veille du PC »

## Ce qu'on veut

- Module actif et PC sur secteur : pas de mise en veille. Sur batterie : comportement normal. Le changement est suivi en direct.
- Réglage du module, activé par défaut.
- `KeepAwake` (chantier_queue.rs) sert déjà à la file de tickets, avec un simple oui / non : il doit accepter plusieurs demandeurs, pour que la fin d'une file ne relâche pas le module Téléphone, ni l'inverse.

## Vérifications

- Tests : deux demandeurs, l'un relâche, le PC reste éveillé.
- À la main sur un portable : secteur, puis batterie.

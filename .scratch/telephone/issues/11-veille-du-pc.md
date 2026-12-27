# Garder le PC éveillé

Status: ready-for-agent
Blocked by: 02

Spec : [../spec.md](../spec.md), section « Veille du PC »

## Ce qu'on veut

- Module actif et PC sur secteur : pas de mise en veille. Sur batterie : comportement normal. Le changement est suivi en direct.
- Réglage du module, activé par défaut.
- `KeepAwake` (`keep_awake.rs`) accepte déjà plusieurs demandeurs (file de tickets, tâches planifiées) : ajouter le module Téléphone sous son propre nom, pour que la fin d'une file ne relâche pas le module Téléphone, ni l'inverse.

## Vérifications

- Tests : deux demandeurs, l'un relâche, le PC reste éveillé.
- À la main sur un portable : secteur, puis batterie.
